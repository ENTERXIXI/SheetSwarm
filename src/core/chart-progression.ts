/**
 * SheetSwarm Progressive Chart Slicing Engine (Pure TypeScript, zero DOM/Window/Canvas).
 * Slices any ChartDataset into deterministic discrete growth steps with locked axis bounds
 * and frontier focus hints so ECharts grows smoothly while micro-pointers track the tip.
 */

import type {
  BarChartDataset,
  ChartAxisBounds,
  ChartDataset,
  ChartFocusHint,
  HeatmapChartDataset,
  LineChartDataset,
  PieChartDataset,
  PieSlice,
  ProgressiveChartFrame,
  SankeyChartDataset,
  SankeyLink,
  ScatterChartDataset,
  TreemapChartDataset,
  TreemapNode,
} from './types';

function round4(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(value * 10000) / 10000;
}

function quantizeTotalSteps(itemCount: number): number {
  if (itemCount <= 1) {
    return 1;
  }
  if (itemCount <= 14) {
    return itemCount;
  }
  return 12;
}

function computeStepAndCount(
  progress: number,
  itemCount: number,
): { stepIndex: number; totalSteps: number; count: number } {
  const totalSteps = quantizeTotalSteps(itemCount);
  if (itemCount <= 0) {
    return { stepIndex: 1, totalSteps: 1, count: 0 };
  }
  const clamped = Math.min(Math.max(progress, 0), 0.999999);
  const stepIndex = Math.max(
    1,
    Math.min(totalSteps, Math.ceil(clamped * totalSteps)),
  );
  const count = Math.max(
    1,
    Math.min(itemCount, Math.ceil((stepIndex / totalSteps) * itemCount)),
  );
  return { stepIndex, totalSteps, count };
}

function computeAxisRange(
  values: number[],
  includeZero: boolean,
  padRatio = 0.08,
): { min: number; max: number } {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return { min: 0, max: 1 };
  }
  let minVal = finite[0];
  let maxVal = finite[0];
  for (let i = 1; i < finite.length; i++) {
    const v = finite[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  let lo = includeZero ? Math.min(0, minVal) : minVal;
  let hi = includeZero ? Math.max(0, maxVal) : maxVal;
  const span = hi - lo;

  if (span <= 0) {
    if (hi === 0) {
      return { min: 0, max: 1 };
    }
    const pad = Math.max(Math.abs(hi) * padRatio, 1);
    lo = includeZero && minVal >= 0 ? 0 : lo - pad;
    hi = includeZero && maxVal <= 0 ? 0 : hi + pad;
  } else {
    const pad = span * padRatio;
    lo = includeZero && minVal >= 0 ? 0 : lo - pad;
    hi = includeZero && maxVal <= 0 ? 0 : hi + pad;
  }

  const outMin = round4(lo);
  const outMax = round4(hi);
  return outMax > outMin ? { min: outMin, max: outMax } : { min: outMin, max: outMin + 1 };
}

function computeStackedExtents(
  seriesList: Array<{ values: number[] }>,
  categoryCount: number,
): number[] {
  const extents: number[] = [];
  for (let i = 0; i < categoryCount; i++) {
    let posSum = 0;
    let negSum = 0;
    for (const s of seriesList) {
      const raw = s.values[i];
      if (!Number.isFinite(raw)) continue;
      if (raw >= 0) {
        posSum += raw;
      } else {
        negSum += raw;
      }
    }
    extents.push(posSum, negSum);
  }
  return extents;
}

function sliceLineDataset(
  dataset: LineChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const n = dataset.categories.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const { stepIndex, count } = computeStepAndCount(progress, n);
  const allVals = dataset.stacked
    ? computeStackedExtents(dataset.series, n)
    : dataset.series.flatMap((s) => s.values);
  const yRange = computeAxisRange(allVals, true, 0.08);
  const axisBounds: ChartAxisBounds = { yMin: yRange.min, yMax: yRange.max };

  const slicedSeries = dataset.series.map((s) => ({
    ...s,
    values: s.values.slice(0, count).map((v) => (Number.isFinite(v) ? v : 0)),
  }));

  const focusHints: ChartFocusHint[] = [];
  let stackedAccum = 0;
  for (let sIdx = 0; sIdx < slicedSeries.length; sIdx++) {
    const vals = slicedSeries[sIdx].values;
    const lastIdx = vals.length - 1;
    if (lastIdx >= 0) {
      const v = vals[lastIdx];
      if (dataset.stacked) {
        stackedAccum += v;
        focusHints.push({
          kind: 'cartesian',
          seriesIndex: sIdx,
          xIndex: lastIdx,
          yValue: round4(stackedAccum),
        });
      } else {
        focusHints.push({
          kind: 'cartesian',
          seriesIndex: sIdx,
          xIndex: lastIdx,
          yValue: v,
        });
      }
    }
  }

  return {
    dataset: {
      ...dataset,
      categories: [...dataset.categories],
      series: slicedSeries,
    },
    stepIndex,
    totalSteps,
    axisBounds,
    focusHints,
  };
}

function sliceBarDataset(
  dataset: BarChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const n = dataset.categories.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const { stepIndex, count } = computeStepAndCount(progress, n);
  const horizontal = Boolean(dataset.horizontal);
  const allVals = dataset.stacked
    ? computeStackedExtents(dataset.series, n)
    : dataset.series.flatMap((s) => s.values);
  const range = computeAxisRange(allVals, true, 0.08);
  const axisBounds: ChartAxisBounds = horizontal
    ? { xMin: range.min, xMax: range.max }
    : { yMin: range.min, yMax: range.max };

  const slicedSeries = dataset.series.map((s) => ({
    ...s,
    values: Array.from({ length: n }, (_, idx) => {
      if (idx < count) {
        const v = s.values[idx];
        return Number.isFinite(v) ? v : 0;
      }
      return 0;
    }),
  }));

  const lastIdx = count - 1;
  const focusHints: ChartFocusHint[] = [];
  if (lastIdx >= 0 && slicedSeries.length > 0) {
    if (horizontal) {
      const val = slicedSeries[0].values[lastIdx] ?? 0;
      focusHints.push({
        kind: 'cartesian',
        seriesIndex: 0,
        xIndex: lastIdx,
        yValue: val,
        horizontal: true,
      });
    } else if (dataset.stacked) {
      let totalVal = 0;
      for (const s of slicedSeries) {
        totalVal += s.values[lastIdx] ?? 0;
      }
      focusHints.push({
        kind: 'cartesian',
        seriesIndex: slicedSeries.length - 1,
        xIndex: lastIdx,
        yValue: round4(totalVal),
      });
    } else {
      let bestSeriesIdx = 0;
      let bestVal = slicedSeries[0].values[lastIdx] ?? 0;
      for (let sIdx = 1; sIdx < slicedSeries.length; sIdx++) {
        const v = slicedSeries[sIdx].values[lastIdx] ?? 0;
        if (Math.abs(v) > Math.abs(bestVal)) {
          bestVal = v;
          bestSeriesIdx = sIdx;
        }
      }
      focusHints.push({
        kind: 'cartesian',
        seriesIndex: bestSeriesIdx,
        xIndex: lastIdx,
        yValue: bestVal,
      });
    }
  }

  return {
    dataset: {
      ...dataset,
      categories: [...dataset.categories],
      series: slicedSeries,
    },
    stepIndex,
    totalSteps,
    axisBounds,
    focusHints,
  };
}

function sliceScatterDataset(
  dataset: ScatterChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const n = dataset.points.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const { stepIndex, count } = computeStepAndCount(progress, n);
  const allGroups = Array.from(new Set(dataset.points.map((p) => p.group)));
  const xRange = computeAxisRange(
    dataset.points.map((p) => p.x),
    false,
    0.08,
  );
  const yRange = computeAxisRange(
    dataset.points.map((p) => p.y),
    false,
    0.08,
  );
  const axisBounds: ChartAxisBounds = {
    xMin: xRange.min,
    xMax: xRange.max,
    yMin: yRange.min,
    yMax: yRange.max,
  };

  const sortedPoints = [...dataset.points].sort((a, b) => {
    if (a.x !== b.x) return a.x - b.x;
    return a.y - b.y;
  });
  const slicedPoints = sortedPoints.slice(0, count);
  const latest = slicedPoints[slicedPoints.length - 1];
  const focusHints: ChartFocusHint[] = latest
    ? [
        {
          kind: 'scatter',
          seriesIndex: Math.max(0, allGroups.indexOf(latest.group)),
          x: latest.x,
          y: latest.y,
        },
      ]
    : [];

  return {
    dataset: {
      ...dataset,
      points: slicedPoints,
    },
    stepIndex,
    totalSteps,
    axisBounds,
    focusHints,
  };
}

function slicePieDataset(
  dataset: PieChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const realSlices = dataset.slices.filter((s) => !s.isPlaceholder);
  const n = realSlices.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const { stepIndex, count } = computeStepAndCount(progress, n);
  const totalValue = realSlices.reduce(
    (acc, s) => acc + (Number.isFinite(s.value) ? Math.max(0, s.value) : 0),
    0,
  );

  const revealed: PieSlice[] = realSlices.slice(0, count).map((s) => ({
    ...s,
    value: Number.isFinite(s.value) ? Math.max(0, s.value) : 0,
  }));
  const revealedSum = revealed.reduce((acc, s) => acc + s.value, 0);
  const prevSum = revealed
    .slice(0, Math.max(0, revealed.length - 1))
    .reduce((acc, s) => acc + s.value, 0);

  const remainingValue = Math.max(0, totalValue - revealedSum);
  const slices: PieSlice[] = [...revealed];
  if (count < n && remainingValue > 1e-9) {
    slices.push({
      name: '',
      value: remainingValue,
      isPlaceholder: true,
    });
  }

  const startRatio = totalValue > 0 ? Math.min(1, prevSum / totalValue) : 0;
  const endRatio = totalValue > 0 ? Math.min(1, revealedSum / totalValue) : 1;

  return {
    dataset: {
      ...dataset,
      slices,
    },
    stepIndex,
    totalSteps,
    focusHints: [
      {
        kind: 'pie-arc',
        startRatio: round4(startRatio),
        endRatio: round4(endRatio),
      },
    ],
  };
}

function sliceHeatmapDataset(
  dataset: HeatmapChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const n = dataset.cells.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const { stepIndex, count } = computeStepAndCount(progress, n);
  const sortedCells = [...dataset.cells].sort((a, b) => {
    const diagA = a[0] + a[1];
    const diagB = b[0] + b[1];
    if (diagA !== diagB) return diagA - diagB;
    if (a[1] !== b[1]) return a[1] - b[1];
    return a[0] - b[0];
  });

  const slicedCells = sortedCells.slice(0, count);
  const latest = slicedCells[slicedCells.length - 1];
  const focusHints: ChartFocusHint[] = latest
    ? [{ kind: 'heatmap', xi: latest[0], yi: latest[1] }]
    : [];

  return {
    dataset: {
      ...dataset,
      xLabels: [...dataset.xLabels],
      yLabels: [...dataset.yLabels],
      cells: slicedCells,
    },
    stepIndex,
    totalSteps,
    focusHints,
  };
}

interface TreemapLeafRef {
  parentIdx: number;
  childIdx: number; // -1 if parent itself is a leaf
}

function sliceTreemapDataset(
  dataset: TreemapChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const realNodes = dataset.nodes.filter((n) => !n.isPlaceholder);
  const leaves: TreemapLeafRef[] = [];
  for (let pIdx = 0; pIdx < realNodes.length; pIdx++) {
    const node = realNodes[pIdx];
    const children = (node.children ?? []).filter((c) => !c.isPlaceholder);
    if (children.length > 0) {
      for (let cIdx = 0; cIdx < children.length; cIdx++) {
        leaves.push({ parentIdx: pIdx, childIdx: cIdx });
      }
    } else {
      leaves.push({ parentIdx: pIdx, childIdx: -1 });
    }
  }

  const n = leaves.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const { stepIndex, count } = computeStepAndCount(progress, n);
  const totalArea = realNodes.reduce(
    (acc, node) => acc + (Number.isFinite(node.value) ? Math.max(0, node.value) : 0),
    0,
  );

  const selectedByParent = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const ref = leaves[i];
    const list = selectedByParent.get(ref.parentIdx) ?? [];
    list.push(ref.childIdx);
    selectedByParent.set(ref.parentIdx, list);
  }

  const slicedNodes: TreemapNode[] = [];
  let revealedArea = 0;

  for (let pIdx = 0; pIdx < realNodes.length; pIdx++) {
    const picked = selectedByParent.get(pIdx);
    if (!picked || picked.length === 0) {
      continue;
    }
    const parent = realNodes[pIdx];
    const children = (parent.children ?? []).filter((c) => !c.isPlaceholder);
    if (children.length > 0) {
      const pickedChildren = picked
        .filter((cIdx) => cIdx >= 0 && cIdx < children.length)
        .map((cIdx) => ({
          ...children[cIdx],
          value: Number.isFinite(children[cIdx].value)
            ? Math.max(0, children[cIdx].value)
            : 0,
        }));
      const subSum = pickedChildren.reduce((acc, c) => acc + c.value, 0);
      revealedArea += subSum;
      slicedNodes.push({
        name: parent.name,
        value: subSum,
        children: pickedChildren,
      });
    } else {
      const val = Number.isFinite(parent.value) ? Math.max(0, parent.value) : 0;
      revealedArea += val;
      slicedNodes.push({
        name: parent.name,
        value: val,
      });
    }
  }

  const remainingValue = Math.max(0, totalArea - revealedArea);
  if (count < n && remainingValue > 1e-9) {
    slicedNodes.push({
      name: '',
      value: remainingValue,
      isPlaceholder: true,
    });
  }

  const ratio = stepIndex / totalSteps;
  const nx = round4(Math.min(0.9, Math.max(0.14, 0.14 + ratio * 0.74)));
  const ny = round4(
    Math.min(0.86, Math.max(0.18, 0.24 + ((stepIndex - 1) % 3) * 0.22 + ratio * 0.14)),
  );

  return {
    dataset: {
      ...dataset,
      nodes: slicedNodes,
    },
    stepIndex,
    totalSteps,
    focusHints: [{ kind: 'normalized', nx, ny }],
  };
}

function resolveSankeyNodeDepth(
  dataset: SankeyChartDataset,
): Map<string, number> {
  const depthMap = new Map<string, number>();
  for (const node of dataset.nodes) {
    if (typeof node.depth === 'number' && Number.isFinite(node.depth)) {
      depthMap.set(node.name, node.depth);
    }
  }
  if (depthMap.size === dataset.nodes.length) {
    return depthMap;
  }

  const incoming = new Set(dataset.links.map((l) => l.target));
  for (const node of dataset.nodes) {
    if (!depthMap.has(node.name) && !incoming.has(node.name)) {
      depthMap.set(node.name, 0);
    }
  }
  for (const link of dataset.links) {
    const srcDepth = depthMap.get(link.source);
    if (srcDepth !== undefined && !depthMap.has(link.target)) {
      depthMap.set(link.target, srcDepth + 1);
    }
  }
  for (const node of dataset.nodes) {
    if (!depthMap.has(node.name)) {
      depthMap.set(node.name, 1);
    }
  }
  return depthMap;
}

function sliceSankeyDataset(
  dataset: SankeyChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const n = dataset.links.length;
  const totalSteps = quantizeTotalSteps(n);
  if (progress >= 1 || n === 0) {
    return {
      dataset,
      stepIndex: totalSteps,
      totalSteps,
      focusHints: [],
    };
  }

  const depthMap = resolveSankeyNodeDepth(dataset);
  const phase1Links: SankeyLink[] = [];
  const phase2Links: SankeyLink[] = [];
  for (const link of dataset.links) {
    const srcDepth = depthMap.get(link.source) ?? 0;
    if (srcDepth === 0) {
      phase1Links.push(link);
    } else {
      phase2Links.push(link);
    }
  }

  const orderedLinks = [...phase1Links, ...phase2Links];
  const { stepIndex, count } = computeStepAndCount(progress, orderedLinks.length);
  const slicedLinks = orderedLinks.slice(0, count);

  const activeNodeNames = new Set<string>();
  for (const link of slicedLinks) {
    activeNodeNames.add(link.source);
    activeNodeNames.add(link.target);
  }
  const slicedNodes = dataset.nodes.filter((node) => activeNodeNames.has(node.name));

  let nx: number;
  let ny: number;
  if (count <= phase1Links.length || phase2Links.length === 0) {
    const denom = Math.max(phase1Links.length, 1);
    const localProgress = count / denom;
    nx = 0.14 + localProgress * 0.36;
    ny = 0.2 + ((count - 1) / denom) * 0.6;
  } else {
    const p2Count = count - phase1Links.length;
    const denom = Math.max(phase2Links.length, 1);
    const localProgress = p2Count / denom;
    nx = 0.52 + localProgress * 0.36;
    ny = 0.2 + ((p2Count - 1) / denom) * 0.6;
  }

  return {
    dataset: {
      ...dataset,
      nodes: slicedNodes.length > 0 ? slicedNodes : [...dataset.nodes],
      links: slicedLinks,
    },
    stepIndex,
    totalSteps,
    focusHints: [
      {
        kind: 'normalized',
        nx: round4(Math.min(0.92, Math.max(0.1, nx))),
        ny: round4(Math.min(0.88, Math.max(0.14, ny))),
      },
    ],
  };
}

/**
 * Deterministically slice any ChartDataset according to progress ∈ [0, 1].
 * - progress >= 1 returns the exact original dataset with no placeholders, no axisBounds, and empty focusHints.
 * - progress ∈ [0, 1) quantizes into discrete steps with locked bounds and frontier focusHints.
 */
export function sliceChartDatasetForProgress(
  dataset: ChartDataset,
  progress: number,
): ProgressiveChartFrame {
  const safeProgress = Number.isFinite(progress) ? progress : 1;

  switch (dataset.kind) {
    case 'line':
      return sliceLineDataset(dataset, safeProgress);
    case 'bar':
      return sliceBarDataset(dataset, safeProgress);
    case 'scatter':
      return sliceScatterDataset(dataset, safeProgress);
    case 'pie':
      return slicePieDataset(dataset, safeProgress);
    case 'heatmap':
      return sliceHeatmapDataset(dataset, safeProgress);
    case 'treemap':
      return sliceTreemapDataset(dataset, safeProgress);
    case 'sankey':
      return sliceSankeyDataset(dataset, safeProgress);
  }
}
