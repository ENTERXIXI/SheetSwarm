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
});

