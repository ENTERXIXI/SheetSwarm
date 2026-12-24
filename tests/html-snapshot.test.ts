import { describe, expect, it } from 'vitest';
import { buildLocalDeterministicInsights } from '../src/core/ai-client';
import { buildOfflineHtmlSnapshot } from '../src/core/html-snapshot';
import { buildDashboardFromTable } from '../src/core/profiler';
import type { DataTable, ExportedChartImage } from '../src/core/types';

// Minimal valid 1x1 transparent PNG Base64
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('M3 self-contained offline HTML report snapshot (html-snapshot.ts)', () => {
  it('escapes script tags against XSS, embeds Base64 charts & KPIs, and contains zero external http/https links', () => {
    const table: DataTable = {
      sourceName: '<script>alert("name")</script>.csv',
      columns: [
        { key: 'col_1', label: '品类<img src=x onerror=alert(1)>', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '销售额', type: 'currency', originalIndex: 1 },
      ],
      rows: [
        { col_1: '<script>alert("xss")</script>', col_2: 12800 },
        { col_1: '智能穿戴', col_2: 24600 },
      ],
      auditLogs: [],
    };

    const dashboard = buildDashboardFromTable(table);
    const insights = buildLocalDeterministicInsights(dashboard);
    const chartImages: ExportedChartImage[] = [
      {
        id: 'chart-1',
        title: '品类占比 <script>bad()</script>',
        subtitle: '2x 离屏导出',
        kind: 'pie',
        act: 2,
        dataUrl: SAMPLE_PNG_DATA_URL,
      },
    ];

    const html = buildOfflineHtmlSnapshot({
      table,
      dashboard,
      chartImages,
      insights,
      aiSummaryText: '重点建议：<script>evil()</script> 聚焦高毛利品类。',
      exportedAt: '2026-12-24 12:00:00',
    });

    // Strict XSS escaping check: zero raw <script> tags
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');

    // Contains Base64 PNG chart & deterministic KPI values
    expect(html).toContain(SAMPLE_PNG_DATA_URL);
    expect(html).toContain('¥37,400');

    // Zero external http:// or https:// resource references
    expect(html).not.toMatch(/https?:\/\//i);
  });
});
