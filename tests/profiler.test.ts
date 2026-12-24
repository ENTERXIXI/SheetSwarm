import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDelimitedBytes } from '../src/core/adapter';
import { buildDashboardFromTable } from '../src/core/profiler';
import type {
  BarChartDataset,
  ChartDataset,
  DataTable,
  PieChartDataset,
  SankeyChartDataset,
} from '../src/core/types';

const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function assertDatasetFinite(dataset: ChartDataset | undefined): void {
  expect(dataset).toBeDefined();
  if (!dataset) return;
  const serialized = JSON.stringify(dataset);
  expect(serialized).not.toContain('NaN');
  expect(serialized).not.toContain('null');

  switch (dataset.kind) {
    case 'line':
    case 'bar':
      expect(dataset.categories.length).toBeGreaterThan(0);
      expect(dataset.series.length).toBeGreaterThan(0);
      for (const s of dataset.series) {
        for (const v of s.values) {
          expect(Number.isFinite(v)).toBe(true);
        }
      }
      break;
    case 'pie':
      expect(dataset.slices.length).toBeGreaterThan(0);
      for (const sl of dataset.slices) {
        expect(Number.isFinite(sl.value)).toBe(true);
      }
      break;
    case 'scatter':
      expect(dataset.points.length).toBeGreaterThan(0);
      for (const pt of dataset.points) {
        expect(Number.isFinite(pt.x)).toBe(true);
        expect(Number.isFinite(pt.y)).toBe(true);
        expect(Number.isFinite(pt.size)).toBe(true);
      }
      break;
    case 'heatmap':
      expect(dataset.cells.length).toBeGreaterThan(0);
      for (const [, , v] of dataset.cells) {
        expect(Number.isFinite(v)).toBe(true);
      }
      break;
    case 'treemap':
      expect(dataset.nodes.length).toBeGreaterThan(0);
      break;
    case 'sankey':
      expect(dataset.nodes.length).toBeGreaterThan(0);
      expect(dataset.links.length).toBeGreaterThan(0);
      break;
  }
}

describe('L2 deterministic profiler & 2-column fallback engine (profiler.ts)', () => {
  it('profiles dirty ecommerce CSV accurately, avoids ID column as metric, and builds full Act 2 & Act 3 BI dashboard', () => {
    const bytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'ecommerce-dirty.csv')),
    );
    const parsed = parseDelimitedBytes(bytes, 'ecommerce-dirty.csv');
    const dashboard = buildDashboardFromTable(parsed.table);

    expect(dashboard.degradedTwoColumnMode).toBe(false);
    expect(dashboard.rowCount).toBe(10);

    // "序号" column must not be treated as a business metric
    const seqProfile = dashboard.profiles.find((p) => p.label === '序号')!;
    expect(seqProfile.isMetric).toBe(false);

    // Primary KPI must equal deterministic GMV sum (2,356,400)
    expect(dashboard.metrics[0].label).toContain('GMV');
    expect(dashboard.metrics[0].value).toBe(2356400);
    expect(dashboard.metrics[0].formula).toMatch(/^=SUM\([A-Z]+2:[A-Z]+11\)$/);

    // Secondary ratio KPI (毛利占比)
    const ratioKpi = dashboard.metrics.find((m) => m.id === 'auto-metric-ratio');
    expect(ratioKpi).toBeDefined();
    expect(ratioKpi?.value).toBe(round2((786566 / 2356400) * 100));

    // Act 2 & Act 3 charts must all be valid and finite
    const act2 = dashboard.charts.filter((c) => c.act === 2);
    const act3 = dashboard.charts.filter((c) => c.act === 3);
    expect(act2.length).toBe(4);
    expect(act3.length).toBe(4);
    for (const chart of dashboard.charts) {
      assertDatasetFinite(chart.dataset);
    }

    // Anomaly detection catches negative percent drop (-16.4%) and/or >2σ outlier (485,000)
    const anomalies = dashboard.events.filter((e) => e.type === 'FLAG_ANOMALY');
    expect(anomalies.length).toBeGreaterThanOrEqual(1);
    expect(anomalies.length).toBeLessThanOrEqual(3);

    // FILL_CELL events must be present and strictly precede CLEAN_CELL in Act 1
    const fillEvents = dashboard.events.filter((e) => e.type === 'FILL_CELL');
    expect(fillEvents.length).toBeGreaterThanOrEqual(6);
    expect(fillEvents.length).toBeLessThanOrEqual(10);
    for (const fe of fillEvents) {
      expect(fe.act).toBe(1);
    }

    const lastFillIdx = dashboard.events.reduce(
      (max, e, idx) => (e.type === 'FILL_CELL' ? idx : max),
      -1,
    );
    const firstCleanIdx = dashboard.events.findIndex((e) => e.type === 'CLEAN_CELL');
    expect(firstCleanIdx).toBeGreaterThan(lastFillIdx);

    // CALC_METRIC events should bind to valid numeric columnKeys
    const calcEvents = dashboard.events.filter((e) => e.type === 'CALC_METRIC');
    const colKeys = new Set(parsed.table.columns.map((c) => c.key));
    expect(calcEvents.some((e) => Boolean(e.columnKey && colKeys.has(e.columnKey)))).toBe(
      true,
    );

    // CLEAN_CELL events must be capped at 8 even though table has many dirty cells
    const cleanEvents = dashboard.events.filter((e) => e.type === 'CLEAN_CELL');
    expect(cleanEvents.length).toBeGreaterThan(0);
    expect(cleanEvents.length).toBeLessThanOrEqual(8);

    // Verify Act 1 -> Act 2 -> Act 3 monotonic choreography order
    const acts = dashboard.events.map((e) => e.act ?? 1);
    for (let i = 1; i < acts.length; i++) {
      expect(acts[i]).toBeGreaterThanOrEqual(acts[i - 1]);
    }
  });

  it('gracefully degrades minimal 2-column CSV into KPI + donut + bar + top bar with zero NaN', () => {
    const bytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'minimal-2col.csv')),
    );
    const parsed = parseDelimitedBytes(bytes, 'minimal-2col.csv');
    const dashboard = buildDashboardFromTable(parsed.table);

    expect(dashboard.degradedTwoColumnMode).toBe(true);
    expect(dashboard.metrics.length).toBe(4);
    expect(dashboard.metrics[0].value).toBe(1146000);

    expect(dashboard.charts.length).toBe(3);
    const donut = dashboard.charts.find((c) => c.kind === 'pie');
    const distBar = dashboard.charts.find(
      (c) => c.kind === 'bar' && !(c.dataset as BarChartDataset).horizontal,
    );
    const topBar = dashboard.charts.find(
      (c) => c.kind === 'bar' && Boolean((c.dataset as BarChartDataset).horizontal),
    );

    expect(donut).toBeDefined();
    expect(distBar).toBeDefined();
    expect(topBar).toBeDefined();

    for (const chart of dashboard.charts) {
      assertDatasetFinite(chart.dataset);
    }

    const donutSum = round2(
      ((donut!.dataset as PieChartDataset).slices ?? []).reduce(
        (s, sl) => s + sl.value,
        0,
      ),
    );
    expect(donutSum).toBe(1146000);
  });

  it('prevents Sankey cycles when cross-layer node names collide and guarantees 100% flow conservation', () => {
    const table: DataTable = {
      sourceName: 'cross-layer-collision.csv',
      columns: [
        { key: 'col_1', label: '来源区域', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '目标区域', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '业务线', type: 'string', originalIndex: 2 },
        { key: 'col_4', label: '调拨金额', type: 'currency', originalIndex: 3 },
      ],
      rows: [
        { col_1: '华东', col_2: '华东', col_3: '直营', col_4: 1200.33 },
        { col_1: '华东', col_2: '华南', col_3: '加盟', col_4: 850.67 },
        { col_1: '华南', col_2: '华东', col_3: '直营', col_4: 640.5 },
        { col_1: '华北', col_2: '华南', col_3: '华北', col_4: 910.25 },
      ],
      auditLogs: [],
    };

    const dashboard = buildDashboardFromTable(table);
    const sankeyChart = dashboard.charts.find((c) => c.kind === 'sankey');
    expect(sankeyChart).toBeDefined();

    const sankey = sankeyChart!.dataset as SankeyChartDataset;
    const nodeNames = sankey.nodes.map((n) => n.name);
    // Every node name must be globally unique across all depths (zero cycles)
    expect(new Set(nodeNames).size).toBe(nodeNames.length);

    const depthByName = new Map(sankey.nodes.map((n) => [n.name, n.depth]));
    // Every edge must move strictly forward (depth(target) === depth(source) + 1)
    for (const link of sankey.links) {
      const sd = depthByName.get(link.source);
      const td = depthByName.get(link.target);
      expect(sd).toBeDefined();
      expect(td).toBeDefined();
      expect(td).toBe(sd! + 1);
    }

    const expectedTotal = round2(1200.33 + 850.67 + 640.5 + 910.25);
    const flow01 = round2(
      sankey.links
        .filter((l) => depthByName.get(l.source) === 0 && depthByName.get(l.target) === 1)
        .reduce((s, l) => s + l.value, 0),
    );
    const flow12 = round2(
      sankey.links
        .filter((l) => depthByName.get(l.source) === 1 && depthByName.get(l.target) === 2)
        .reduce((s, l) => s + l.value, 0),
    );
    expect(flow01).toBe(expectedTotal);
    expect(flow12).toBe(expectedTotal);

    // Every depth-1 intermediate node must satisfy exact inFlow === outFlow conservation
    for (const mid of sankey.nodes.filter((n) => n.depth === 1)) {
      const inFlow = round2(
        sankey.links.filter((l) => l.target === mid.name).reduce((s, l) => s + l.value, 0),
      );
      const outFlow = round2(
        sankey.links.filter((l) => l.source === mid.name).reduce((s, l) => s + l.value, 0),
      );
      expect(inFlow).toBe(outFlow);
    }
  });

  it('caps CLEAN_CELL swarm events at 8 on large tables with many dirty cells', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      col_1: `类目${(i % 5) + 1}`,
      col_2: 100 + i * 10,
    }));
    const auditLogs = rows.map((_, i) => ({
      rowIndex: i,
      columnKey: 'col_2',
      rawValue: `¥${100 + i * 10}`,
      cleanedValue: 100 + i * 10,
      rule: 'currency_strip' as const,
    }));
    const table: DataTable = {
      sourceName: 'many-dirty.csv',
      columns: [
        { key: 'col_1', label: '类目', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '金额', type: 'currency', originalIndex: 1 },
      ],
      rows,
      auditLogs,
    };

    const dashboard = buildDashboardFromTable(table);
    const cleanEvents = dashboard.events.filter((e) => e.type === 'CLEAN_CELL');
    expect(cleanEvents).toHaveLength(8);
  });

  it('preserves 3~4 decimal aggregation precision and exact Sankey conservation with 10000x scaling', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      col_1: i < 5 ? '批次A' : '批次B',
      col_2: i % 2 === 0 ? '渠道X' : '渠道Y',
      col_3: 0.0045,
    }));
    const table: DataTable = {
      sourceName: 'micro-decimals.csv',
      columns: [
        { key: 'col_1', label: '批次', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '单次损耗', type: 'number', originalIndex: 2 },
      ],
      rows,
      auditLogs: [],
    };

    const dashboard = buildDashboardFromTable(table);
    expect(dashboard.metrics[0].value).toBe(0.045);

    const sankey = dashboard.charts.find((c) => c.kind === 'sankey')
      ?.dataset as SankeyChartDataset;
    expect(sankey).toBeDefined();
    const totalFlow = Math.round(
      sankey.links.reduce((s, l) => s + l.value, 0) * 10000,
    ) / 10000;
    expect(totalFlow).toBe(0.045);
  });

  it('scales percent metrics by 100x in ECharts datasets with % unit instead of showing 0.14%', () => {
    const table: DataTable = {
      sourceName: 'conversion.csv',
      columns: [
        { key: 'col_1', label: '大区', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '转化率', type: 'percent', originalIndex: 2 },
      ],
      rows: [
        { col_1: '华东', col_2: '直播', col_3: 0.142 },
        { col_1: '华南', col_2: '货架', col_3: 0.258 },
        { col_1: '华北', col_2: '私域', col_3: 0.185 },
      ],
      auditLogs: [],
    };

    const dashboard = buildDashboardFromTable(table);
    const donut = dashboard.charts.find((c) => c.kind === 'pie')
      ?.dataset as PieChartDataset;
    expect(donut.unit).toBe('%');
    const sliceMap = new Map(donut.slices.map((s) => [s.name, s.value]));
    expect(sliceMap.get('华东')).toBe(14.2);
    expect(sliceMap.get('华南')).toBe(25.8);
    expect(sliceMap.get('华北')).toBe(18.5);
  });

  it('aggregates mixed-sign bidirectional ledgers by absolute magnitude in Donut/Treemap/Sankey and annotates subtitle', () => {
    const table: DataTable = {
      sourceName: 'bank-bidirectional.csv',
      columns: [
        { key: 'col_1', label: '日期', type: 'date', originalIndex: 0 },
        { key: 'col_2', label: '账户', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '收支分类', type: 'string', originalIndex: 2 },
        { key: 'col_4', label: '变动金额', type: 'currency', originalIndex: 3 },
      ],
      rows: [
        { col_1: '2026-01-01', col_2: '招行卡', col_3: '工资收入', col_4: 15000 },
        { col_1: '2026-01-03', col_2: '招行卡', col_3: '房租支出', col_4: -4200 },
        { col_1: '2026-01-05', col_2: '微信', col_3: '餐饮支出', col_4: -1800 },
        { col_1: '2026-01-10', col_2: '微信', col_3: '理财分红', col_4: 600 },
      ],
      auditLogs: [],
    };

    const dashboard = buildDashboardFromTable(table);
    const expectedAbsTotal = 15000 + 4200 + 1800 + 600;

    const donutChart = dashboard.charts.find((c) => c.kind === 'pie')!;
    const treemapChart = dashboard.charts.find((c) => c.kind === 'treemap')!;
    const sankeyChart = dashboard.charts.find((c) => c.kind === 'sankey')!;

    expect(donutChart.subtitle).toContain('含双向正负流水，按绝对规模聚合');
    expect(treemapChart.subtitle).toContain('含双向正负流水，按绝对规模聚合');
    expect(sankeyChart.subtitle).toContain('含双向正负流水，按绝对规模聚合');

    // Negative outflow rows must NOT be dropped in Donut or Sankey
    const donutSum = (donutChart.dataset as PieChartDataset).slices.reduce(
      (s, sl) => s + sl.value,
      0,
    );
    expect(donutSum).toBe(expectedAbsTotal);

    const sankey = sankeyChart.dataset as SankeyChartDataset;
    const depthByName = new Map(sankey.nodes.map((n) => [n.name, n.depth]));
    const layer01Flow = sankey.links
      .filter((l) => depthByName.get(l.source) === 0 && depthByName.get(l.target) === 1)
      .reduce((s, l) => s + l.value, 0);
    expect(layer01Flow).toBe(expectedAbsTotal);
  });

  it('applies ProfileOverrides to recompute KPIs and charts deterministically and safely falls back on invalid keys', () => {
    const bytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'ecommerce-dirty.csv')),
    );
    const parsed = parseDelimitedBytes(bytes, 'ecommerce-dirty.csv');
    const profitCol = parsed.table.columns.find((c) => c.label === '毛利(元)')!;
    const channelCol = parsed.table.columns.find((c) => c.label === '销售渠道')!;

    const overridden = buildDashboardFromTable(parsed.table, {
      primaryMetricKey: profitCol.key,
      secondaryMetricKey: null,
      primaryDimensionKey: channelCol.key,
    });

    expect(overridden.metrics[0].label).toContain('毛利');
    expect(overridden.metrics[0].value).toBe(786566);
    expect(overridden.resolvedMapping?.primaryMetricKey).toBe(profitCol.key);
    expect(overridden.resolvedMapping?.secondaryMetricKey).toBeNull();
    expect(overridden.resolvedMapping?.primaryDimensionKey).toBe(channelCol.key);

    const donut = overridden.charts.find((c) => c.kind === 'pie')!;
    expect(donut.dimensionKey).toBe(channelCol.key);
    expect(donut.title).toContain('销售渠道');

    // Invalid keys must safely fall back without crashing
    const fallback = buildDashboardFromTable(parsed.table, {
      primaryMetricKey: 'non_existent_metric',
      primaryDimensionKey: 'non_existent_dim',
    });
    expect(fallback.metrics[0].value).toBe(2356400);
    expect(fallback.charts.length).toBeGreaterThanOrEqual(4);
  });

  it('emits progressive FILL_CELL batch + revealAllRemaining strictly before CLEAN_CELL on >12-row tables', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      col_1: `大区${(i % 3) + 1}`,
      col_2: `渠道${(i % 2) + 1}`,
      col_3: 1000 + i * 100,
    }));
    const table: DataTable = {
      sourceName: 'progressive-fill.csv',
      columns: [
        { key: 'col_1', label: '大区', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '金额', type: 'currency', originalIndex: 2 },
      ],
      rows,
      auditLogs: [
        {
          rowIndex: 2,
          columnKey: 'col_3',
          rawValue: '¥1,200',
          cleanedValue: 1200,
          rule: 'currency_strip',
        },
      ],
    };

    const dashboard = buildDashboardFromTable(table);
    const fillEvents = dashboard.events.filter((e) => e.type === 'FILL_CELL');
    expect(fillEvents.length).toBeGreaterThanOrEqual(7);
    expect(fillEvents.length).toBeLessThanOrEqual(11);
    expect(fillEvents[fillEvents.length - 1].revealAllRemaining).toBe(true);

    const sampledRows = new Set<number>();
    for (const fe of fillEvents.slice(0, -1)) {
      for (const r of fe.rowIndices ?? [fe.rowIndex]) {
        sampledRows.add(r);
      }
    }
    expect(sampledRows.size).toBe(12);

    const lastFillIdx = dashboard.events.reduce(
      (max, e, idx) => (e.type === 'FILL_CELL' ? idx : max),
      -1,
    );
    const firstCleanIdx = dashboard.events.findIndex((e) => e.type === 'CLEAN_CELL');
    expect(firstCleanIdx).toBeGreaterThan(lastFillIdx);
  });
});

