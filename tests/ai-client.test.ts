import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildLocalDeterministicInsights,
  buildSanitizedDigest,
  streamBusinessInsights,
} from '../src/core/ai-client';
import { buildDashboardFromTable } from '../src/core/profiler';
import type { DataTable } from '../src/core/types';

function createSensitiveSampleTable(): DataTable {
  return {
    sourceName: 'sensitive-sales.csv',
    columns: [
      { key: 'col_1', label: '日期', type: 'date', originalIndex: 0 },
      { key: 'col_2', label: '大区', type: 'string', originalIndex: 1 },
      { key: 'col_3', label: '渠道', type: 'string', originalIndex: 2 },
      { key: 'col_4', label: '销售额', type: 'currency', originalIndex: 3 },
      { key: 'col_5', label: '环比', type: 'percent', originalIndex: 4 },
      { key: 'col_6', label: '机密备注', type: 'string', originalIndex: 5 },
    ],
    rows: [
      {
        col_1: '2026-01-05',
        col_2: '华东',
        col_3: '天猫',
        col_4: 120000,
        col_5: 0.12,
        col_6: 'SECRET_PII_ID_110101199001019999_VIP_PHONE_13800138000',
      },
      {
        col_1: '2026-01-12',
        col_2: '华南',
        col_3: '抖音',
        col_4: 95000,
        col_5: -0.18,
        col_6: 'CONFIDENTIAL_CONTRACT_XYZ_987654',
      },
      {
        col_1: '2026-01-19',
        col_2: '华东',
        col_3: '抖音',
        col_4: 110000,
        col_5: 0.08,
        col_6: 'INTERNAL_SECRET_BANK_CARD_6222021234',
      },
      {
        col_1: '2026-01-26',
        col_2: '华北',
        col_3: '京东',
        col_4: 80000,
        col_5: 0.04,
        col_6: 'PRIVATE_NOTE_DO_NOT_UPLOAD',
      },
    ],
    auditLogs: [
      {
        rowIndex: 0,
        columnKey: 'col_4',
        rawValue: '¥120,000',
        cleanedValue: 120000,
        rule: 'currency_strip',
      },
    ],
  };
}

describe('M3 sanitized AI digest & SSE client (ai-client.ts)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never leaks raw table.rows or sensitive string remarks inside buildSanitizedDigest()', () => {
    const table = createSensitiveSampleTable();
    const dashboard = buildDashboardFromTable(table);
    const digest = buildSanitizedDigest(table, dashboard);

    const serialized = JSON.stringify(digest);
    expect(serialized).not.toContain('SECRET_PII_ID_110101199001019999');
    expect(serialized).not.toContain('13800138000');
    expect(serialized).not.toContain('CONFIDENTIAL_CONTRACT_XYZ_987654');
    expect(serialized).not.toContain('INTERNAL_SECRET_BANK_CARD_6222021234');
    expect(serialized).not.toContain('PRIVATE_NOTE_DO_NOT_UPLOAD');

    expect(digest.rowCount).toBe(4);
    expect(digest.columnCount).toBe(6);
    expect(digest.metrics.length).toBeGreaterThanOrEqual(3);
    expect(digest.charts.length).toBeGreaterThan(0);
    for (const ch of digest.charts) {
      expect(ch.topBuckets.length).toBeLessThanOrEqual(5);
    }
    expect(digest.anomalies.length).toBeGreaterThanOrEqual(1);
    expect(digest.anomalies[0].rowNumber).toBe(2);
  });

  it('produces 3 non-empty deterministic local Chinese insights without any API Key', () => {
    const table = createSensitiveSampleTable();
    const dashboard = buildDashboardFromTable(table);
    const insights = buildLocalDeterministicInsights(dashboard);

    expect(insights).toHaveLength(3);
    expect(insights.map((i) => i.category)).toEqual([
      'overview',
      'concentration',
      'anomaly',
    ]);
    for (const item of insights) {
      expect(item.title.trim().length).toBeGreaterThan(0);
      expect(item.detail.trim().length).toBeGreaterThan(10);
    }
  });

  it('concatenates chunked SSE deltas via mock fetch and handles plain JSON & Ollama CORS errors', async () => {
    const table = createSensitiveSampleTable();
    const dashboard = buildDashboardFromTable(table);
    const digest = buildSanitizedDigest(table, dashboard);

    // 1. Chunked SSE stream split mid-line
    const encoder = new TextEncoder();
    const ssePart1 =
      'data: {"choices":[{"delta":{"content":"核心结论："}}]}\n\ndata: {"choices":[{"delta":';
    const ssePart2 =
      '{"content":"华东表现领跑。"}}]}\n\ndata: [DONE]\n\n';

    const mockStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePart1));
        controller.enqueue(encoder.encode(ssePart2));
        controller.close();
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(mockStream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
    );

    const deltas: string[] = [];
    const result = await streamBusinessInsights(
      { baseUrl: 'https://api.example.com/v1', model: 'test-model', apiKey: 'sk-test' },
      digest,
      { onDelta: (c) => deltas.push(c) },
    );

    expect(deltas).toEqual(['核心结论：', '华东表现领跑。']);
    expect(result).toBe('核心结论：华东表现领跑。');

    // 2. Non-streaming plain JSON fallback
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '普通 JSON 洞察输出' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const jsonResult = await streamBusinessInsights(
      { baseUrl: 'https://api.example.com/v1/', model: 'test-model' },
      digest,
    );
    expect(jsonResult).toBe('普通 JSON 洞察输出');

    // 2b. Multi-line JSON body returned over text/plain stream without application/json header
    const prettyJson = JSON.stringify(
      { choices: [{ message: { content: '多行 JSON 代理兜底洞察' } }] },
      null,
      2,
    );
    const jsonStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(prettyJson.slice(0, 24)));
        controller.enqueue(encoder.encode(prettyJson.slice(24)));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(jsonStream, {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        }),
      ),
    );
    const multiLineJsonResult = await streamBusinessInsights(
      { baseUrl: 'https://api.example.com/v1', model: 'test-model' },
      digest,
    );
    expect(multiLineJsonResult).toBe('多行 JSON 代理兜底洞察');

    // 3. Ollama localhost network/CORS error message hint
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    );

    await expect(
      streamBusinessInsights(
        { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
        digest,
      ),
    ).rejects.toThrow(/OLLAMA_ORIGINS/);
  });
});
