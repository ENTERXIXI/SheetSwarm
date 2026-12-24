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
});
