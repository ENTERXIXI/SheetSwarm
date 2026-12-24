/**
 * M3 Self-Contained Offline HTML Report Generator (Pure TypeScript, zero DOM/Window/Canvas/node:*).
 * Produces a single-file offline HTML document with inline CSS, KPIs, Chinese insights,
 * Base64 2x PNG charts, and up to 200 cleaned detail rows — strictly escaped and zero external links.
 */

import type {
  CellValue,
  ColumnMeta,
  FlagAnomalyEvent,
  WorkbookExportPayload,
} from './types';

const MAX_HTML_PREVIEW_ROWS = 200;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCellText(value: CellValue, col: ColumnMeta): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'number') {
    if (col.type === 'currency') {
      return Number.isInteger(value)
        ? `¥${value.toLocaleString('en-US')}`
        : `¥${value.toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
    }
    if (col.type === 'percent') {
      const pct = (value * 100).toFixed(1);
      return `${value >= 0 ? '+' : ''}${pct}%`;
    }
    if (Number.isInteger(value)) {
      return value.toLocaleString('en-US');
    }
    const abs = Math.abs(value);
    if (abs > 0 && abs < 1) {
      return String(Math.round(value * 10000) / 10000);
    }
    return value.toFixed(2);
  }
  return String(value);
}

function isSafeImageDataUrl(url: string): boolean {
  return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(url.trim());
}

/**
 * Build a 100% offline, self-contained single-file HTML report string.
 */
export function buildOfflineHtmlSnapshot(payload: WorkbookExportPayload): string {
  const { table, dashboard, chartImages, insights, aiSummaryText } = payload;
  const exportedAt = payload.exportedAt ?? new Date().toISOString().replace('T', ' ').slice(0, 19);

  const cleanedSet = new Set<string>();
  for (const log of table.auditLogs) {
    if (log.rule !== 'header_skip') {
      cleanedSet.add(`${log.rowIndex}:${log.columnKey}`);
    }
  }

  const anomalyMap = new Map<string, FlagAnomalyEvent>();
  for (const evt of dashboard.events) {
    if (evt.type === 'FLAG_ANOMALY') {
      anomalyMap.set(`${evt.rowIndex}:${evt.columnKey}`, evt);
    }
  }

  const kpiCardsHtml = dashboard.metrics
    .map((m) => {
      const formulaHtml = m.formula
        ? `<span class="kpi-formula">${escapeHtml(m.formula)}</span>`
        : '';
      return `<article class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">${escapeHtml(m.label)}</span>${formulaHtml}</div>
        <div class="kpi-val">${escapeHtml(m.formattedValue)}</div>
      </article>`;
    })
    .join('\n');

  const trimmedAi = aiSummaryText?.trim() ?? '';
  const aiBlockHtml = trimmedAi
    ? `<div class="ai-box">
        <div class="ai-box-head">AI 脱敏经营洞察</div>
        <div class="ai-box-body">${escapeHtml(trimmedAi).replace(/\r?\n/g, '<br/>')}</div>
      </div>`
    : '';

  const localInsightsHtml = insights
    .map(
      (item) => `<article class="insight-card">
        <h3 class="insight-title">${escapeHtml(item.title)}</h3>
        <p class="insight-detail">${escapeHtml(item.detail)}</p>
      </article>`,
    )
    .join('\n');

  const validCharts = chartImages.filter((img) => isSafeImageDataUrl(img.dataUrl));
  const chartsHtml =
    validCharts.length > 0
      ? validCharts
          .map(
            (img) => `<figure class="chart-card">
        <figcaption class="chart-head">
          <div>
            <div class="chart-title">${escapeHtml(img.title)}</div>
            ${img.subtitle ? `<div class="chart-sub">${escapeHtml(img.subtitle)}</div>` : ''}
          </div>
          <span class="chart-kind">${escapeHtml(img.kind)}</span>
        </figcaption>
        <img class="chart-img" src="${escapeHtml(img.dataUrl.trim())}" alt="${escapeHtml(img.title)}" />
      </figure>`,
          )
          .join('\n')
      : '<p class="empty-note">当前报告未附带图表快照。</p>';

  const previewCount = Math.min(table.rows.length, MAX_HTML_PREVIEW_ROWS);
  const theadHtml =
    `<tr><th class="col-idx">#</th>` +
    table.columns
      .map((col) => {
        const isNum =
          col.type === 'currency' || col.type === 'number' || col.type === 'percent';
        return `<th class="${isNum ? 'is-num' : ''}">${escapeHtml(col.label)}</th>`;
      })
      .join('') +
    `</tr>`;

  const tbodyRows: string[] = [];
  for (let r = 0; r < previewCount; r++) {
    const row = table.rows[r];
    const cellsHtml = table.columns
      .map((col) => {
        const key = `${r}:${col.key}`;
        const classes: string[] = [];
        if (col.type === 'currency' || col.type === 'number' || col.type === 'percent') {
          classes.push('is-num');
        }
        if (cleanedSet.has(key)) {
          classes.push('is-cleaned');
        }
        if (anomalyMap.has(key)) {
          classes.push('is-anomaly');
        }
        const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
        return `<td${clsAttr}>${escapeHtml(formatCellText(row[col.key], col))}</td>`;
      })
      .join('');
    tbodyRows.push(`<tr><td class="col-idx">${r + 1}</td>${cellsHtml}</tr>`);
  }

  const truncationBanner =
    table.rows.length > MAX_HTML_PREVIEW_ROWS
      ? `<p class="table-note">注：明细表展示前 ${MAX_HTML_PREVIEW_ROWS} 行（共 ${table.rows.length.toLocaleString('en-US')} 行已全量参与统计与图表聚合）。</p>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(dashboard.title)} · 离线分析报告</title>
<style>
  :root {
    --bg: #f1f5f9;
    --surface: #ffffff;
    --subtle: #f8fafc;
    --border: #e2e8f0;
    --text: #0f172a;
    --muted: #64748b;
    --blue: #2563eb;
    --blue-soft: #dbeafe;
    --green-bg: #ecfdf5;
    --green-text: #047857;
    --orange-bg: #fff7ed;
    --orange-text: #c2410c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif;
    line-height: 1.55;
  }
  .page { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
  .hero {
    background: linear-gradient(135deg, #0f172a, #1e3a8a);
    color: #f8fafc;
    border-radius: 14px;
    padding: 22px 26px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .hero h1 { margin: 0; font-size: 22px; font-weight: 700; }
  .hero-meta { margin: 6px 0 0; font-size: 13px; color: #cbd5e1; }
  .hero-badge {
    font-size: 12px;
    font-weight: 600;
    padding: 5px 12px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.18);
    color: #bae6fd;
    border: 1px solid rgba(56, 189, 248, 0.35);
  }
  .section {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 18px 20px;
  }
  .section-title {
    margin: 0 0 14px;
    font-size: 15px;
    font-weight: 700;
    color: var(--text);
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 12px;
  }
  .kpi-card {
    background: var(--subtle);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
  }
  .kpi-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
  .kpi-label { font-size: 12.5px; font-weight: 600; color: #475569; }
  .kpi-formula {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10px;
    color: var(--blue);
    background: var(--blue-soft);
    padding: 1px 6px;
    border-radius: 4px;
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .kpi-val { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .ai-box {
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    border-radius: 10px;
    padding: 14px 16px;
    margin-bottom: 14px;
  }
  .ai-box-head { font-size: 13px; font-weight: 700; color: #1d4ed8; margin-bottom: 6px; }
  .ai-box-body { font-size: 13px; color: #1e293b; }
  .insight-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
  }
  .insight-card {
    background: var(--subtle);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
  }
  .insight-title { margin: 0 0 6px; font-size: 13.5px; font-weight: 700; color: var(--text); }
  .insight-detail { margin: 0; font-size: 12.5px; color: #334155; }
  .chart-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .chart-card {
    margin: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
  }
  .chart-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 8px; }
  .chart-title { font-size: 13.5px; font-weight: 700; }
  .chart-sub { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
  .chart-kind {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10px;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg);
    color: var(--muted);
  }
  .chart-img { display: block; width: 100%; height: auto; border-radius: 6px; }
  .table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
  th, td { border-bottom: 1px solid var(--border); border-right: 1px solid var(--border); padding: 6px 10px; white-space: nowrap; text-align: left; }
  thead th { background: #f1f5f9; font-weight: 600; color: #334155; }
  tbody tr:nth-child(even) td { background: #fafcff; }
  .col-idx { text-align: center; color: var(--muted); background: #f8fafc !important; width: 42px; }
  .is-num { text-align: right; }
  td.is-cleaned { background: var(--green-bg) !important; color: var(--green-text); font-weight: 600; }
  td.is-anomaly { background: var(--orange-bg) !important; color: var(--orange-text); font-weight: 700; }
  .table-note, .empty-note { margin: 10px 0 0; font-size: 12px; color: var(--muted); }
  .footer { text-align: center; font-size: 11.5px; color: var(--muted); padding-top: 4px; }
  @media (max-width: 820px) {
    .chart-grid { grid-template-columns: 1fr; }
  }
  @media print {
    body { background: #ffffff; padding: 0; }
    .section, .chart-card { break-inside: avoid; }
  }
</style>
</head>
<body>
<div class="page">
  <header class="hero">
    <div>
      <h1>${escapeHtml(dashboard.title)}</h1>
      <p class="hero-meta">数据源：${escapeHtml(table.sourceName)} · ${dashboard.rowCount.toLocaleString('en-US')} 行 × ${dashboard.columnCount} 列 · 导出时间：${escapeHtml(exportedAt)}</p>
    </div>
    <span class="hero-badge">100% 本地确定性计算 · 单文件离线报告</span>
  </header>

  <section class="section">
    <h2 class="section-title">核心指标总览（KPI）</h2>
    <div class="kpi-grid">${kpiCardsHtml}</div>
  </section>

  <section class="section">
    <h2 class="section-title">经营洞察与复核建议</h2>
    ${aiBlockHtml}
    <div class="insight-grid">${localInsightsHtml}</div>
  </section>

  <section class="section">
    <h2 class="section-title">可视化看板（${validCharts.length} 张 2x 高清图表）</h2>
    <div class="chart-grid">${chartsHtml}</div>
  </section>

  <section class="section">
    <h2 class="section-title">清洗后明细预览（前 ${previewCount} 行 / 共 ${table.rows.length.toLocaleString('en-US')} 行）</h2>
    <div class="table-wrap">
      <table>
        <thead>${theadHtml}</thead>
        <tbody>${tbodyRows.join('\n')}</tbody>
      </table>
    </div>
    ${truncationBanner}
  </section>

  <footer class="footer">由 SheetSwarm 本地浏览器引擎离线生成 · 零外链 · 原始明细未上传服务器</footer>
</div>
</body>
</html>`;
}
