/**
 * ComputeClient: Manages background Web Worker execution with automatic
 * singlefile / worker-less main-thread async fallback and stale-request cancellation.
 */

import type {
  BatchFileInput,
  BatchIngestOutput,
  ComputeWorkerRequest,
  ComputeWorkerResponse,
  IngestResult,
} from '../core/types';
import { createComputeWorker } from './spawn-worker';

interface PendingTask {
  request: ComputeWorkerRequest;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

const MODULE_IMPORT_ERROR_RE =
  /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module/i;

function isModuleImportErrorMessage(msg: string): boolean {
  return MODULE_IMPORT_ERROR_RE.test(msg);
}

/**
 * Detect Safari / Chrome / Firefox dynamic ES module import errors (e.g. Worker
 * dynamic import failure or stale deployment chunk 404).
 */
export function isModuleLoadError(msg: string): boolean {
  return isModuleImportErrorMessage(msg);
}

export class ComputeClient {
  private worker: Worker | null = null;
  private workerDisabled = false;
  private nextRequestId = 0;
  private latestRequestId = 0;
  private pending = new Map<number, PendingTask>();

  constructor() {
    if (import.meta.env.MODE === 'singlefile' || typeof Worker === 'undefined') {
      this.workerDisabled = true;
    }
  }

  public isUsingWorker(): boolean {
    return !this.workerDisabled && this.worker !== null;
  }

  public async parseCsvBytes(
    buffer: ArrayBuffer,
    sourceName: string,
  ): Promise<IngestResult | null> {
    return this.dispatch<IngestResult>({
      requestId: this.allocateRequestId(),
      type: 'csv-bytes',
      sourceName,
      buffer,
    });
  }

  public async parseXlsxBytes(
    buffer: ArrayBuffer,
    sourceName: string,
  ): Promise<IngestResult | null> {
    return this.dispatch<IngestResult>({
      requestId: this.allocateRequestId(),
      type: 'xlsx-bytes',
      sourceName,
      buffer,
    });
  }

  public async parsePastedText(
    text: string,
    sourceName = '剪贴板数据.tsv',
  ): Promise<IngestResult | null> {
    return this.dispatch<IngestResult>({
      requestId: this.allocateRequestId(),
      type: 'pasted-text',
      sourceName,
      text,
    });
  }

  public async parseBatchInputs(
    items: BatchFileInput[],
  ): Promise<BatchIngestOutput | null> {
    return this.dispatch<BatchIngestOutput>({
      requestId: this.allocateRequestId(),
      type: 'batch-inputs',
      items,
    });
  }

  public destroy(): void {
    this.latestRequestId = ++this.nextRequestId;
    for (const task of this.pending.values()) {
      task.resolve(null);
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private allocateRequestId(): number {
    this.nextRequestId += 1;
    this.latestRequestId = this.nextRequestId;

    // Resolve any superseded in-flight tasks with null so callers discard stale results
    for (const [id, task] of this.pending.entries()) {
      if (id < this.latestRequestId) {
        this.pending.delete(id);
        task.resolve(null);
      }
    }

    return this.latestRequestId;
  }

  private ensureWorker(): Worker | null {
    if (this.workerDisabled) {
      return null;
    }
    if (this.worker) {
      return this.worker;
    }
    if (import.meta.env.MODE === 'singlefile' || typeof Worker === 'undefined') {
      this.workerDisabled = true;
      return null;
    }

    try {
      const worker = createComputeWorker();
      if (!worker) {
        this.workerDisabled = true;
        return null;
      }

      worker.onmessage = (event: MessageEvent<ComputeWorkerResponse>) => {
        const msg = event.data;
        if (!msg || typeof msg.requestId !== 'number') {
          return;
        }
        const task = this.pending.get(msg.requestId);
        if (!task) {
          return;
        }
        this.pending.delete(msg.requestId);

        if (msg.requestId !== this.latestRequestId) {
          task.resolve(null);
          return;
        }

        if (msg.ok) {
          if ('batchResult' in msg) {
            const hasModuleImportErr = msg.batchResult.failedFiles.some((f) =>
              isModuleImportErrorMessage(f.error),
            );
            if (hasModuleImportErr) {
              this.disableWorkerAndFallbackPending();
              this.runOnMainThread(task.request).then(task.resolve, task.reject);
              return;
            }
            task.resolve(msg.batchResult);
          } else {
            task.resolve(msg.result);
          }
        } else if (isModuleImportErrorMessage(msg.error)) {
          this.disableWorkerAndFallbackPending();
          this.runOnMainThread(task.request).then(task.resolve, task.reject);
        } else {
          task.reject(new Error(msg.error));
        }
      };

      worker.onerror = () => {
        // Worker failed to boot or load (e.g. file:// origin): fall back seamlessly to main thread
        this.disableWorkerAndFallbackPending();
      };

      this.worker = worker;
      return worker;
    } catch {
      this.workerDisabled = true;
      return null;
    }
  }

  private disableWorkerAndFallbackPending(): void {
    this.workerDisabled = true;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }

    const activeTasks = Array.from(this.pending.entries());
    this.pending.clear();

    for (const [id, task] of activeTasks) {
      if (id !== this.latestRequestId) {
        task.resolve(null);
        continue;
      }
      this.runOnMainThread(task.request).then(task.resolve, task.reject);
    }
  }

  private dispatch<T>(request: ComputeWorkerRequest): Promise<T | null> {
    const worker = this.ensureWorker();
    if (!worker) {
      return this.runOnMainThread<T>(request);
    }

    return new Promise<T | null>((resolve, reject) => {
      this.pending.set(request.requestId, {
        request,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      try {
        worker.postMessage(request);
      } catch {
        this.pending.delete(request.requestId);
        this.disableWorkerAndFallbackPending();
        this.runOnMainThread<T>(request).then(resolve, reject);
      }
    });
  }

  private async runOnMainThread<T>(
    request: ComputeWorkerRequest,
  ): Promise<T | null> {
    // Yield one macrotask so UI loading state paints smoothly before parsing
    await new Promise<void>((r) => setTimeout(r, 0));
    if (request.requestId !== this.latestRequestId) {
      return null;
    }

    if (request.type === 'batch-inputs') {
      const { executeBatchIngest } = await import('./pipeline');
      const batchResult = await executeBatchIngest(request.items);
      if (request.requestId !== this.latestRequestId) {
        return null;
      }
      return batchResult as unknown as T;
    }

    const { executeIngestRequest } = await import('./pipeline');
    const result = await executeIngestRequest(request);
    if (request.requestId !== this.latestRequestId) {
      return null;
    }
    return result as unknown as T;
  }
}
