import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComputeClient, isModuleLoadError } from '../src/worker/client';
import type { ComputeWorkerRequest, ComputeWorkerResponse } from '../src/core/types';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ComputeClient fallback & stale-request guard', () => {
  it('falls back seamlessly on main thread when Worker is unavailable and discards superseded requests', async () => {
    const client = new ComputeClient();

    const p1 = client.parsePastedText('品类\t金额\nA\t100\nB\t200', 'first.tsv');
    const p2 = client.parsePastedText('品类\t金额\nC\t300\nD\t500', 'second.tsv');

    const [r1, r2] = await Promise.all([p1, p2]);

    // First request must be superseded and resolved as null
    expect(r1).toBeNull();
    expect(r2).not.toBeNull();
    expect(r2!.table.sourceName).toBe('second.tsv');
    expect(r2!.dashboard.degradedTwoColumnMode).toBe(true);
    expect(r2!.dashboard.metrics[0].value).toBe(800);
    expect(client.isUsingWorker()).toBe(false);

    client.destroy();
  });

  it('atomically parses multi-file batch via parseBatchInputs without mutual cancellation and isolates broken files', async () => {
    const client = new ComputeClient();
    const enc = new TextEncoder();

    const csv1 = enc.encode('日期,渠道,金额\n2026-01-01,抖音,1200\n2026-01-02,天猫,1800').buffer;
    const csv2 = enc.encode('日期,渠道,金额\n2026-02-01,抖音,2500').buffer;
    const badXlsx = enc.encode('corrupted-xlsx-payload').buffer;

    const batch = await client.parseBatchInputs([
      { sourceName: 'jan.csv', kind: 'csv-bytes', buffer: csv1 },
      { sourceName: 'broken.xlsx', kind: 'xlsx-bytes', buffer: badXlsx },
      { sourceName: 'feb.csv', kind: 'csv-bytes', buffer: csv2 },
    ]);

    expect(batch).not.toBeNull();
    expect(batch!.sheets).toHaveLength(2);
    expect(batch!.sheets.map((s) => s.sourceFile)).toEqual(['jan.csv', 'feb.csv']);
    expect(batch!.failedFiles).toHaveLength(1);
    expect(batch!.failedFiles[0].sourceName).toBe('broken.xlsx');
    expect(batch!.sheets[0].dashboard.metrics[0].value).toBe(3000);
    expect(batch!.sheets[1].dashboard.metrics[0].value).toBe(2500);

    client.destroy();
  });

  it('accurately detects Safari, Chrome, and Firefox dynamic module import error messages', () => {
    expect(isModuleLoadError('TypeError: Importing a module script failed.')).toBe(
      true,
    );
    expect(
      isModuleLoadError(
        'TypeError: Failed to fetch dynamically imported module: https://example.com/assets/exceljs-abc.js',
      ),
    ).toBe(true);
    expect(
      isModuleLoadError(
        'TypeError: error loading dynamically imported module: https://example.com/assets/exceljs-abc.js',
      ),
    ).toBe(true);
    expect(isModuleLoadError('未解析出有效表头或数据行')).toBe(false);
    expect(isModuleLoadError('')).toBe(false);
  });

  it('automatically disables Worker and retries on main thread when Worker fails with Safari module script import error', async () => {
    let terminatedCount = 0;

    class MockFailingModuleWorker {
      public onmessage: ((event: MessageEvent<ComputeWorkerResponse>) => void) | null =
        null;
      public onerror: ((event: Event) => void) | null = null;

      public postMessage(request: ComputeWorkerRequest): void {
        queueMicrotask(() => {
          if (!this.onmessage) {
            return;
          }
          if (request.type === 'batch-inputs') {
            this.onmessage({
              data: {
                requestId: request.requestId,
                ok: true,
                type: 'batch-inputs',
                batchResult: {
                  sheets: [],
                  failedFiles: [
                    {
                      sourceName: request.items[0]?.sourceName ?? 'test.xlsx',
                      error: 'Importing a module script failed.',
                    },
                  ],
                },
              },
            } as unknown as MessageEvent<ComputeWorkerResponse>);
          } else {
            this.onmessage({
              data: {
                requestId: request.requestId,
                ok: false,
                error: 'Importing a module script failed.',
              },
            } as unknown as MessageEvent<ComputeWorkerResponse>);
          }
        });
      }

      public terminate(): void {
        terminatedCount += 1;
      }
    }

    vi.stubGlobal('Worker', MockFailingModuleWorker);

    // 1. Batch request returning Safari module import error inside failedFiles
    const batchClient = new ComputeClient();
    const enc = new TextEncoder();
    const csvBuf = enc.encode('日期,渠道,金额\n2026-01-01,抖音,1500\n2026-01-02,天猫,2500').buffer;

    const batchRes = await batchClient.parseBatchInputs([
      { sourceName: 'sales.csv', kind: 'csv-bytes', buffer: csvBuf },
    ]);

    expect(batchRes).not.toBeNull();
    expect(batchRes!.failedFiles).toHaveLength(0);
    expect(batchRes!.sheets).toHaveLength(1);
    expect(batchRes!.sheets[0].dashboard.metrics[0].value).toBe(4000);
    expect(batchClient.isUsingWorker()).toBe(false);
    expect(terminatedCount).toBe(1);
    batchClient.destroy();

    // 2. Single request returning ok: false with Safari module import error
    const singleClient = new ComputeClient();
    const singleRes = await singleClient.parsePastedText(
      '渠道\t金额\n抖音\t600\n天猫\t900',
      'safari-fallback.tsv',
    );
    expect(singleRes).not.toBeNull();
    expect(singleRes!.dashboard.metrics[0].value).toBe(1500);
    expect(singleClient.isUsingWorker()).toBe(false);
    expect(terminatedCount).toBe(2);
    singleClient.destroy();
  });
});


