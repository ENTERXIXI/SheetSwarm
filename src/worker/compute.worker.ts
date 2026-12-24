/**
 * Background Web Worker for L1 parsing + L2 deterministic profiling.
 * Prevents large spreadsheet parsing from blocking the 60fps swarm cursor canvas.
 */

import type { ComputeWorkerRequest, ComputeWorkerResponse } from '../core/types';
import { executeBatchIngest, executeIngestRequest } from './pipeline';

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<ComputeWorkerRequest>) => void) | null;
  postMessage: (message: ComputeWorkerResponse) => void;
}

const workerScope = self as unknown as WorkerScopeLike;

workerScope.onmessage = async (event: MessageEvent<ComputeWorkerRequest>) => {
  const req = event.data;
  if (!req || typeof req.requestId !== 'number') {
    return;
  }

  try {
    if (req.type === 'batch-inputs') {
      const batchResult = await executeBatchIngest(req.items);
      const response: ComputeWorkerResponse = {
        requestId: req.requestId,
        ok: true,
        type: 'batch-inputs',
        batchResult,
      };
      workerScope.postMessage(response);
      return;
    }

    const result = await executeIngestRequest(req);
    const response: ComputeWorkerResponse = {
      requestId: req.requestId,
      ok: true,
      result,
    };
    workerScope.postMessage(response);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : '解析表格时发生未知错误，请检查文件格式。';
    const response: ComputeWorkerResponse = {
      requestId: req.requestId,
      ok: false,
      error: message,
    };
    workerScope.postMessage(response);
  }
};
