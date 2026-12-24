import { describe, expect, it } from 'vitest';
import { ComputeClient } from '../src/worker/client';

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
});

