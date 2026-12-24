import { describe, expect, it } from 'vitest';
import { getPresetBundle, listPresetBundles, PRESET_IDS } from '../src/core/presets';
import type {
  BarChartDataset,
  HeatmapChartDataset,
  LineChartDataset,
  PieChartDataset,
  SankeyChartDataset,
  TreemapChartDataset,
} from '../src/core/types';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

describe('deterministic preset engine (Node environment)', () => {
  it('exposes ecommerce (18x9) and personal-ledger (18x6) presets', () => {
    expect(typeof window).toBe('undefined');
    expect(PRESET_IDS).toEqual(['ecommerce', 'personal-ledger']);

    const eco = getPresetBundle('ecommerce');
    expect(eco.table.rows).toHaveLength(18);
    expect(eco.table.columns).toHaveLength(9);
    expect(eco.table.auditLogs.length).toBeGreaterThanOrEqual(4);
    expect(eco.dashboard.resolvedMapping).toEqual({
      primaryMetricKey: 'gmv',
      secondaryMetricKey: 'profit',
      primaryDimensionKey: 'region',
      secondaryDimensionKey: 'channel',
    });

    const ledger = getPresetBundle('personal-ledger');
    expect(ledger.table.rows).toHaveLength(18);
    expect(ledger.table.columns).toHaveLength(6);
    expect(ledger.table.auditLogs.length).toBeGreaterThanOrEqual(4);
    expect(ledger.dashboard.resolvedMapping).toEqual({
      primaryMetricKey: 'amount',
      secondaryMetricKey: null,
      primaryDimensionKey: 'account',
      secondaryDimensionKey: 'category',
    });
  });

  it('computes ecommerce metrics and all chart aggregations strictly from table.rows', () => {
    const bundle = getPresetBundle('ecommerce');
    const rows = bundle.table.rows;

    const expectedGmv = round2(rows.reduce((s, r) => s + Number(r.gmv), 0));
    const expectedProfit = round2(rows.reduce((s, r) => s + Number(r.profit), 0));
    const expectedAvgRoi = round2(
      rows.reduce((s, r) => s + Number(r.roi), 0) / rows.length,
    );
    const expectedMarginPct = round2((expectedProfit / expectedGmv) * 100);

    const metricById = new Map(bundle.dashboard.metrics.map((m) => [m.id, m]));
    expect(metricById.get('metric-total-gmv')?.value).toBe(expectedGmv);
    expect(metricById.get('metric-total-profit')?.value).toBe(expectedProfit);
    expect(metricById.get('metric-avg-roi')?.value).toBe(expectedAvgRoi);
    expect(metricById.get('metric-margin-rate')?.value).toBe(expectedMarginPct);

    const line = bundle.dashboard.charts.find((c) => c.kind === 'line')
      ?.dataset as LineChartDataset;
    expect(round2(line.series[0].values.reduce((a, b) => a + b, 0))).toBe(expectedGmv);
    expect(round2(line.series[1].values.reduce((a, b) => a + b, 0))).toBe(expectedProfit);

    const stacked = bundle.dashboard.charts.find(
      (c) => c.kind === 'bar' && c.act === 2,
    )?.dataset as BarChartDataset;
    const stackedTotal = round2(
      stacked.series.flatMap((s) => s.values).reduce((a, b) => a + b, 0),
    );
    expect(stackedTotal).toBe(expectedGmv);

    const treemap = bundle.dashboard.charts.find((c) => c.kind === 'treemap')
      ?.dataset as TreemapChartDataset;
    expect(round2(treemap.nodes.reduce((a, n) => a + n.value, 0))).toBe(expectedGmv);
    for (const parent of treemap.nodes) {
      const childSum = round2((parent.children ?? []).reduce((a, c) => a + c.value, 0));
      expect(childSum).toBe(parent.value);
    }

    const heatmap = bundle.dashboard.charts.find((c) => c.kind === 'heatmap')
      ?.dataset as HeatmapChartDataset;
    expect(round2(heatmap.cells.reduce((a, cell) => a + cell[2], 0))).toBe(expectedGmv);

    const donut = bundle.dashboard.charts.find((c) => c.kind === 'pie')
      ?.dataset as PieChartDataset;
    expect(round2(donut.slices.reduce((a, sl) => a + sl.value, 0))).toBe(expectedGmv);
  });

  it('computes personal-ledger metrics strictly from table.rows', () => {
    const bundle = getPresetBundle('personal-ledger');
    const rows = bundle.table.rows;

    const expectedTotal = round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    const expectedAvg = round2(expectedTotal / rows.length);
    const expectedMax = round2(Math.max(...rows.map((r) => Number(r.amount))));

    const metricById = new Map(bundle.dashboard.metrics.map((m) => [m.id, m]));
    expect(metricById.get('ledger-total-expense')?.value).toBe(expectedTotal);
    expect(metricById.get('ledger-avg-ticket')?.value).toBe(expectedAvg);
    expect(metricById.get('ledger-max-expense')?.value).toBe(expectedMax);

    const donut = bundle.dashboard.charts.find((c) => c.kind === 'pie')
      ?.dataset as PieChartDataset;
    expect(round2(donut.slices.reduce((a, sl) => a + sl.value, 0))).toBe(expectedTotal);
  });

  it('guarantees Sankey edge weight conservation and full 3-act / 4-event coverage on every preset', () => {
    for (const bundle of listPresetBundles()) {
      const primaryMetricKey = bundle.id === 'ecommerce' ? 'gmv' : 'amount';
      const expectedTotal = round2(
        bundle.table.rows.reduce((s, r) => s + Number(r[primaryMetricKey]), 0),
      );

      // Verify Sankey flow conservation across Layer 0 -> 1 -> 2
      const sankey = bundle.dashboard.charts.find((c) => c.kind === 'sankey')
        ?.dataset as SankeyChartDataset;
      expect(sankey).toBeDefined();

      const depthByName = new Map(sankey.nodes.map((n) => [n.name, n.depth]));
      const layer01Sum = round2(
        sankey.links
          .filter((l) => depthByName.get(l.source) === 0 && depthByName.get(l.target) === 1)
          .reduce((a, l) => a + l.value, 0),
      );
      const layer12Sum = round2(
        sankey.links
          .filter((l) => depthByName.get(l.source) === 1 && depthByName.get(l.target) === 2)
          .reduce((a, l) => a + l.value, 0),
      );
      expect(layer01Sum).toBe(expectedTotal);
      expect(layer12Sum).toBe(expectedTotal);

      for (const midNode of sankey.nodes.filter((n) => n.depth === 1)) {
        const inFlow = round2(
          sankey.links
            .filter((l) => l.target === midNode.name)
            .reduce((a, l) => a + l.value, 0),
        );
        const outFlow = round2(
          sankey.links
            .filter((l) => l.source === midNode.name)
            .reduce((a, l) => a + l.value, 0),
        );
        expect(inFlow).toBe(outFlow);
      }

      // Verify Act 2 (4 charts) and Act 3 (4 charts)
      const act2Charts = bundle.dashboard.charts.filter((c) => c.act === 2);
      const act3Charts = bundle.dashboard.charts.filter((c) => c.act === 3);
      expect(act2Charts).toHaveLength(4);
      expect(act3Charts).toHaveLength(4);

      // Verify all 5 SwarmEvent types and all 3 acts are present
      const eventTypes = new Set(bundle.dashboard.events.map((e) => e.type));
      expect(eventTypes.has('FILL_CELL')).toBe(true);
      expect(eventTypes.has('CLEAN_CELL')).toBe(true);
      expect(eventTypes.has('CALC_METRIC')).toBe(true);
      expect(eventTypes.has('DRAW_CHART')).toBe(true);
      expect(eventTypes.has('FLAG_ANOMALY')).toBe(true);

      const fillEvents = bundle.dashboard.events.filter((e) => e.type === 'FILL_CELL');
      expect(fillEvents.length).toBeGreaterThanOrEqual(6);
      expect(fillEvents[fillEvents.length - 1].revealAllRemaining).toBe(true);

      const lastFillIdx = bundle.dashboard.events.reduce(
        (max, e, idx) => (e.type === 'FILL_CELL' ? idx : max),
        -1,
      );
      const firstCleanIdx = bundle.dashboard.events.findIndex(
        (e) => e.type === 'CLEAN_CELL',
      );
      expect(lastFillIdx).toBeGreaterThanOrEqual(0);
      expect(firstCleanIdx).toBeGreaterThan(lastFillIdx);

      const calcEvents = bundle.dashboard.events.filter((e) => e.type === 'CALC_METRIC');
      const colKeys = new Set(bundle.table.columns.map((c) => c.key));
      for (const ce of calcEvents) {
        expect(ce.columnKey).toBeDefined();
        expect(colKeys.has(ce.columnKey!)).toBe(true);
      }

      const anomalyEvents = bundle.dashboard.events.filter(
        (e) => e.type === 'FLAG_ANOMALY',
      );
      expect(anomalyEvents.length).toBeGreaterThanOrEqual(2);

      const acts = bundle.dashboard.events.map((e) => e.act ?? 1);
      for (let i = 1; i < acts.length; i++) {
        expect(acts[i]).toBeGreaterThanOrEqual(acts[i - 1]);
      }

      const eventActs = new Set(acts);
      expect(eventActs.has(1)).toBe(true);
      expect(eventActs.has(2)).toBe(true);
      expect(eventActs.has(3)).toBe(true);
    }
  });
});
