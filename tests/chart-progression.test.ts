import { describe, expect, it } from 'vitest';
import { sliceChartDatasetForProgress } from '../src/core/chart-progression';
import { getPresetBundle } from '../src/core/presets';
import type {
  BarChartDataset,
  ChartDataset,
  HeatmapChartDataset,
  LineChartDataset,
  PieChartDataset,
  SankeyChartDataset,
  ScatterChartDataset,
  TreemapChartDataset,
} from '../src/core/types';

function assertNoNaN(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value), `${path} must be a finite number (got ${value})`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoNaN(item, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaN(v, `${path}.${k}`);
    }
  }
}

describe('sliceChartDatasetForProgress (M6 progressive chart engine)', () => {
  it('slices line charts with locked y-axis bounds, full categories, zero NaN, and per-series frontier hints', () => {
    const dataset: LineChartDataset = {
      kind: 'line',
      categories: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月'],
      series: [
        { name: 'GMV', values: [120, 150, 180, 210, 195, 240, 260, 310] },
        { name: '利润', values: [30, 42, 50, 58, 52, 68, 74, 92] },
      ],
      unit: '元',
    };

    const f25 = sliceChartDatasetForProgress(dataset, 0.25);
    const f50 = sliceChartDatasetForProgress(dataset, 0.5);
    const f100 = sliceChartDatasetForProgress(dataset, 1);

    assertNoNaN(f25);
    assertNoNaN(f50);
    assertNoNaN(f100);

    expect(f25.dataset.kind).toBe('line');
    if (f25.dataset.kind === 'line' && f50.dataset.kind === 'line') {
      expect(f25.dataset.categories).toEqual(dataset.categories);
      expect(f25.dataset.series[0].values.length).toBeLessThan(f50.dataset.series[0].values.length);
      expect(f50.dataset.series[0].values.length).toBeLessThan(dataset.categories.length);
      expect(f25.axisBounds?.yMin).toBeDefined();
      expect(f25.axisBounds?.yMax).toBeDefined();
      expect(f25.axisBounds!.yMax!).toBeGreaterThan(310);
      expect(f25.axisBounds).toEqual(f50.axisBounds);
      expect(f25.focusHints).toHaveLength(2);
      expect(f25.focusHints[0].kind).toBe('cartesian');
    }

    expect(f100.dataset).toBe(dataset);
    expect(f100.axisBounds).toBeUndefined();
    expect(f100.focusHints).toEqual([]);
    expect(f100.stepIndex).toBe(f100.totalSteps);
  });

  it('slices vertical stacked bar and horizontal Top-N bar charts without axis jumping', () => {
    const verticalBar: BarChartDataset = {
      kind: 'bar',
      categories: ['华东', '华南', '华北', '西南', '华中', '西北'],
      stacked: true,
      series: [
        { name: '天猫', values: [100, 80, 70, 60, 50, 40] },
        { name: '抖音', values: [90, 75, 65, 55, 45, 35] },
      ],
      unit: '元',
    };

    const v25 = sliceChartDatasetForProgress(verticalBar, 0.25);
    const v50 = sliceChartDatasetForProgress(verticalBar, 0.5);
    const v100 = sliceChartDatasetForProgress(verticalBar, 1);
    assertNoNaN(v25);
    assertNoNaN(v50);
    assertNoNaN(v100);

    expect(v25.axisBounds?.yMin).toBe(0);
    expect(v25.axisBounds?.yMax).toBeGreaterThan(190);
    expect(v25.axisBounds).toEqual(v50.axisBounds);
    if (v25.dataset.kind === 'bar' && v50.dataset.kind === 'bar') {
      expect(v25.dataset.series[0].values[0]).toBe(100);
      expect(v25.dataset.series[0].values[5]).toBe(0);
      expect(v50.dataset.series[0].values[2]).toBe(70);
      expect(v50.dataset.series[0].values[5]).toBe(0);
    }
    expect(v25.focusHints[0]).toMatchObject({ kind: 'cartesian' });
    expect(v100.dataset).toBe(verticalBar);
    expect(v100.axisBounds).toBeUndefined();
    expect(v100.focusHints).toEqual([]);

    const horizontalBar: BarChartDataset = {
      kind: 'bar',
      horizontal: true,
      categories: ['Top1', 'Top2', 'Top3', 'Top4', 'Top5', 'Top6'],
      series: [{ name: '销售额', values: [600, 500, 400, 300, 200, 100] }],
      unit: '元',
    };

    const h25 = sliceChartDatasetForProgress(horizontalBar, 0.25);
    const h50 = sliceChartDatasetForProgress(horizontalBar, 0.5);
    const h100 = sliceChartDatasetForProgress(horizontalBar, 1);
    assertNoNaN(h25);
    assertNoNaN(h50);

    expect(h25.axisBounds?.xMin).toBe(0);
    expect(h25.axisBounds?.xMax).toBeGreaterThan(600);
    if (h25.dataset.kind === 'bar' && h50.dataset.kind === 'bar') {
      // Top 1 reveals first, later ranks stay 0 until revealed
      expect(h25.dataset.series[0].values[0]).toBe(600);
      expect(h25.dataset.series[0].values[5]).toBe(0);
      expect(h50.dataset.series[0].values[2]).toBe(400);
      expect(h50.dataset.series[0].values[5]).toBe(0);
    }
    expect(h25.focusHints[0]).toMatchObject({ kind: 'cartesian', horizontal: true });
    expect(h100.dataset).toBe(horizontalBar);
    expect(h100.axisBounds).toBeUndefined();
  });

  it('slices scatter charts sorted by x ascending with 8% padded locked x/y bounds', () => {
    const scatter: ScatterChartDataset = {
      kind: 'scatter',
      xLabel: '订单数',
      yLabel: '毛利率',
      sizeLabel: 'GMV',
      points: [
        { name: 'P3', group: 'B', x: 50, y: 28, size: 500 },
        { name: 'P1', group: 'A', x: 10, y: 15, size: 200 },
        { name: 'P4', group: 'B', x: 90, y: 35, size: 900 },
        { name: 'P2', group: 'A', x: 30, y: 22, size: 400 },
        { name: 'P5', group: 'C', x: 110, y: 40, size: 1200 },
        { name: 'P6', group: 'C', x: 130, y: 45, size: 1500 },
      ],
    };

    const s25 = sliceChartDatasetForProgress(scatter, 0.25);
    const s50 = sliceChartDatasetForProgress(scatter, 0.5);
    const s100 = sliceChartDatasetForProgress(scatter, 1);

    assertNoNaN(s25);
    assertNoNaN(s50);
    assertNoNaN(s100);

    expect(s25.axisBounds?.xMin).toBeLessThan(10);
    expect(s25.axisBounds?.xMax).toBeGreaterThan(130);
    expect(s25.axisBounds?.yMin).toBeLessThan(15);
    expect(s25.axisBounds?.yMax).toBeGreaterThan(45);
    expect(s25.axisBounds).toEqual(s50.axisBounds);

    if (s25.dataset.kind === 'scatter' && s50.dataset.kind === 'scatter') {
      expect(s25.dataset.points.length).toBeLessThan(s50.dataset.points.length);
      for (let i = 1; i < s50.dataset.points.length; i++) {
        expect(s50.dataset.points[i].x).toBeGreaterThanOrEqual(
          s50.dataset.points[i - 1].x,
        );
      }
    }
    expect(s25.focusHints[0]?.kind).toBe('scatter');
    expect(s100.dataset).toBe(scatter);
    expect(s100.axisBounds).toBeUndefined();
    expect(s100.focusHints).toEqual([]);
  });

  it('slices pie/donut charts with strict total conservation via placeholder and zero placeholders at progress=1', () => {
    const pie: PieChartDataset = {
      kind: 'pie',
      donut: true,
      slices: [
        { name: '华东', value: 420.5 },
        { name: '华南', value: 310.25 },
        { name: '华北', value: 189.25 },
        { name: '西南', value: 80.0 },
      ],
      unit: '元',
    };
    const expectedTotal = pie.slices.reduce((a, s) => a + s.value, 0);

    for (const p of [0.25, 0.5]) {
      const frame = sliceChartDatasetForProgress(pie, p);
      assertNoNaN(frame);
      expect(frame.dataset.kind).toBe('pie');
      if (frame.dataset.kind === 'pie') {
        const sum = frame.dataset.slices.reduce((a, s) => a + s.value, 0);
        expect(sum).toBeCloseTo(expectedTotal, 6);
        const placeholders = frame.dataset.slices.filter((s) => s.isPlaceholder);
        expect(placeholders).toHaveLength(1);
        expect(placeholders[0].name).toBe('');
        expect(placeholders[0].value).toBeGreaterThan(0);
      }
      expect(frame.focusHints).toHaveLength(1);
      expect(frame.focusHints[0].kind).toBe('pie-arc');
      if (frame.focusHints[0].kind === 'pie-arc') {
        expect(frame.focusHints[0].endRatio).toBeGreaterThanOrEqual(
          frame.focusHints[0].startRatio,
        );
        expect(frame.focusHints[0].endRatio).toBeLessThanOrEqual(1);
      }
    }

    const full = sliceChartDatasetForProgress(pie, 1);
    expect(full.dataset).toBe(pie);
    if (full.dataset.kind === 'pie') {
      expect(full.dataset.slices.some((s) => s.isPlaceholder)).toBe(false);
    }
    expect(full.focusHints).toEqual([]);
  });

  it('slices heatmap charts strictly in diagonal wave order (xi + yi, yi) while locking visualMap min/max', () => {
    const heatmap: HeatmapChartDataset = {
      kind: 'heatmap',
      xLabels: ['X0', 'X1', 'X2'],
      yLabels: ['Y0', 'Y1', 'Y2'],
      min: 10,
      max: 90,
      cells: [
        [2, 2, 90],
        [0, 2, 30],
        [1, 1, 50],
        [2, 0, 70],
        [0, 0, 10],
        [1, 0, 40],
        [0, 1, 20],
        [2, 1, 80],
        [1, 2, 60],
      ],
    };

    const h25 = sliceChartDatasetForProgress(heatmap, 0.25);
    const h50 = sliceChartDatasetForProgress(heatmap, 0.5);
    const h100 = sliceChartDatasetForProgress(heatmap, 1);

    assertNoNaN(h25);
    assertNoNaN(h50);
    assertNoNaN(h100);

    if (h25.dataset.kind === 'heatmap' && h50.dataset.kind === 'heatmap') {
      expect(h25.dataset.min).toBe(10);
      expect(h25.dataset.max).toBe(90);
      expect(h25.dataset.cells.length).toBeLessThan(h50.dataset.cells.length);
      for (let i = 1; i < h50.dataset.cells.length; i++) {
        const prev = h50.dataset.cells[i - 1];
        const curr = h50.dataset.cells[i];
        const prevDiag = prev[0] + prev[1];
        const currDiag = curr[0] + curr[1];
        expect(currDiag).toBeGreaterThanOrEqual(prevDiag);
        if (currDiag === prevDiag) {
          expect(curr[1]).toBeGreaterThanOrEqual(prev[1]);
        }
      }
      // First cell must be (0, 0)
      expect(h25.dataset.cells[0][0]).toBe(0);
      expect(h25.dataset.cells[0][1]).toBe(0);
    }

    expect(h25.focusHints[0]?.kind).toBe('heatmap');
    expect(h100.dataset).toBe(heatmap);
    expect(h100.focusHints).toEqual([]);
  });

  it('slices nested treemap charts with placeholder area conservation and normalized focus hints', () => {
    const treemap: TreemapChartDataset = {
      kind: 'treemap',
      nodes: [
        {
          name: '华东',
          value: 500,
          children: [
            { name: '天猫', value: 300 },
            { name: '抖音', value: 200 },
          ],
        },
        {
          name: '华南',
          value: 300,
          children: [
            { name: '京东', value: 180 },
            { name: '私域', value: 120 },
          ],
        },
      ],
      unit: '元',
    };

    const t25 = sliceChartDatasetForProgress(treemap, 0.25);
    const t50 = sliceChartDatasetForProgress(treemap, 0.5);
    const t100 = sliceChartDatasetForProgress(treemap, 1);

    assertNoNaN(t25);
    assertNoNaN(t50);
    assertNoNaN(t100);

    for (const frame of [t25, t50]) {
      expect(frame.dataset.kind).toBe('treemap');
      if (frame.dataset.kind === 'treemap') {
        const sum = frame.dataset.nodes.reduce((a, n) => a + n.value, 0);
        expect(sum).toBeCloseTo(800, 6);
        const placeholders = frame.dataset.nodes.filter((n) => n.isPlaceholder);
        expect(placeholders).toHaveLength(1);
        expect(placeholders[0].value).toBeGreaterThan(0);
      }
      expect(frame.focusHints[0]?.kind).toBe('normalized');
    }

    expect(t100.dataset).toBe(treemap);
    if (t100.dataset.kind === 'treemap') {
      expect(t100.dataset.nodes.some((n) => n.isPlaceholder)).toBe(false);
    }
    expect(t100.focusHints).toEqual([]);
  });

  it('slices 3-layer sankey charts depth 0->1 first then depth 1->2 with left-to-right focus hints', () => {
    const sankey: SankeyChartDataset = {
      kind: 'sankey',
      nodes: [
        { name: 'L0_A', depth: 0 },
        { name: 'L0_B', depth: 0 },
        { name: 'L1_X', depth: 1 },
        { name: 'L1_Y', depth: 1 },
        { name: 'L2_P', depth: 2 },
        { name: 'L2_Q', depth: 2 },
      ],
      links: [
        { source: 'L1_X', target: 'L2_P', value: 60 },
        { source: 'L0_A', target: 'L1_X', value: 60 },
        { source: 'L1_Y', target: 'L2_Q', value: 40 },
        { source: 'L0_B', target: 'L1_Y', value: 40 },
      ],
      unit: '元',
    };

    const s25 = sliceChartDatasetForProgress(sankey, 0.25);
    const s50 = sliceChartDatasetForProgress(sankey, 0.5);
    const s75 = sliceChartDatasetForProgress(sankey, 0.75);
    const s100 = sliceChartDatasetForProgress(sankey, 1);

    assertNoNaN(s25);
    assertNoNaN(s50);
    assertNoNaN(s75);
    assertNoNaN(s100);

    if (s25.dataset.kind === 'sankey' && s50.dataset.kind === 'sankey' && s75.dataset.kind === 'sankey') {
      // Early steps must only contain depth 0->1 links
      expect(s25.dataset.links.every((l) => l.source.startsWith('L0_'))).toBe(true);
      expect(s50.dataset.links.every((l) => l.source.startsWith('L0_'))).toBe(true);
      // Later steps include depth 1->2 links
      expect(s75.dataset.links.some((l) => l.source.startsWith('L1_'))).toBe(true);
    }

    const hint25 = s25.focusHints[0];
    const hint75 = s75.focusHints[0];
    expect(hint25?.kind).toBe('normalized');
    expect(hint75?.kind).toBe('normalized');
    if (hint25?.kind === 'normalized' && hint75?.kind === 'normalized') {
      expect(hint75.nx).toBeGreaterThan(hint25.nx);
    }

    expect(s100.dataset).toBe(sankey);
    expect(s100.focusHints).toEqual([]);
  });

  it('handles every chart dataset from both built-in presets cleanly across 0.25, 0.5, and 1.0', () => {
    for (const presetId of ['ecommerce', 'personal-ledger'] as const) {
      const bundle = getPresetBundle(presetId);
      for (const spec of bundle.dashboard.charts) {
        const ds: ChartDataset | undefined = spec.dataset;
        expect(ds).toBeDefined();
        if (!ds) continue;

        for (const p of [0.25, 0.5, 1]) {
          const frame = sliceChartDatasetForProgress(ds, p);
          assertNoNaN(frame, `${presetId}.${spec.id}@${p}`);
          expect(() => JSON.stringify(frame)).not.toThrow();
          expect(JSON.stringify(frame)).not.toContain('NaN');
          if (p === 1) {
            expect(frame.dataset).toBe(ds);
            expect(frame.axisBounds).toBeUndefined();
            expect(frame.focusHints).toEqual([]);
          }
        }
      }
    }
  });
});
