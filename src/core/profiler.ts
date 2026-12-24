/**
 * L2 Auto Field Profiler, Deterministic Aggregation & 2-Column Fallback Engine.
 * Pure TypeScript — zero DOM / Window / Canvas / node:* dependencies.
 */

import type {
  BarChartDataset,
  CellValue,
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  ColumnProfile,
  DashboardSpec,
  DataTable,
  FlagAnomalyEvent,
  HeatmapChartDataset,
  LineChartDataset,
  MetricSummary,
  PieChartDataset,
  SankeyChartDataset,
  SankeyLink,
  SankeyNode,
  ScatterChartDataset,
  SwarmEvent,
  TreemapChartDataset,
  TreemapNode,
} from './types';

const PALETTE = [
  '#2563eb',
  '#10b981',
  '#0ea5e9',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#14b8a6',
  '#6366f1',
];

const ID_HEADER_RE =
  /(^id$|_id$|编号|单号|流水号|订单号|交易单号|商户单号|序号|工号|手机号|电话|邮编|账号|卡号|身份证|code|sku|uuid|serial|phone|tel|^no\.?$)/i;

function round2(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function toCents(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round(n * 100);
}

function fromCents(cents: number): number {
  return cents / 100;
}

function asNumber(v: CellValue | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function asLabel(v: CellValue | undefined): string {
  if (v === null || v === undefined) {
    return '未分类';
  }
  const s = String(v).trim();
  return s.length > 0 ? s : '未分类';
}

function columnLetter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function unitForColumn(col: ColumnMeta | undefined): string {
  if (!col) return '条';
  if (col.type === 'currency') return '元';
  if (col.type === 'percent') return '%';
  return '';
}

function formatMetricValue(value: number, col: ColumnMeta | undefined): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (!col) {
    return `${Math.round(safe).toLocaleString('en-US')} 条`;
  }
  if (col.type === 'currency') {
    const abs = Math.abs(safe);
    if (Number.isInteger(safe) || abs >= 10000) {
      return `¥${Math.round(safe).toLocaleString('en-US')}`;
    }
    return `¥${round2(safe).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (col.type === 'percent') {
    return `${round2(safe * 100).toFixed(1)}%`;
  }
  return Number.isInteger(safe)
    ? safe.toLocaleString('en-US')
    : round2(safe).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}

function isSequentialIdColumn(
  col: ColumnMeta,
  numericVals: number[],
  uniqueCount: number,
): boolean {
  if (ID_HEADER_RE.test(col.label.trim())) {
    return true;
  }
  if (col.type !== 'number' || numericVals.length < 4 || uniqueCount !== numericVals.length) {
    return false;
  }
  // Check if strictly integer sequential 1,2,3,... or 0,1,2,...
  const allInts = numericVals.every((v) => Number.isInteger(v));
  if (!allInts) {
    return false;
  }
  let monotonicStepOne = true;
  for (let i = 1; i < numericVals.length; i++) {
    if (numericVals[i] - numericVals[i - 1] !== 1) {
      monotonicStepOne = false;
      break;
    }
  }
  return monotonicStepOne && (numericVals[0] === 0 || numericVals[0] === 1);
}

/**
 * Compute deterministic ColumnProfile statistics for all columns in a DataTable.
 */
export function profileColumns(table: DataTable): ColumnProfile[] {
  const { columns, rows } = table;

  return columns.map((col) => {
    const values = rows.map((r) => r[col.key]);
    const nonNull = values.filter(
      (v): v is string | number | boolean =>
        v !== null && v !== undefined && v !== '',
    );
    const numericVals = nonNull.filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v),
    );
    const uniqueCount = new Set(nonNull.map((v) => String(v))).size;
    const isNumericType =
      col.type === 'currency' || col.type === 'number' || col.type === 'percent';

    let min: number | string | undefined;
    let max: number | string | undefined;
    let sum: number | undefined;
    let mean: number | undefined;

    if (isNumericType && numericVals.length > 0) {
      let minV = numericVals[0];
      let maxV = numericVals[0];
      let sumV = 0;
      for (const v of numericVals) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
        sumV += v;
      }
      min = round2(minV);
      max = round2(maxV);
      sum = round2(sumV);
      mean = round2(sumV / numericVals.length);
    } else if (nonNull.length > 0) {
      const strs = nonNull.map((v) => String(v)).sort();
      min = strs[0];
      max = strs[strs.length - 1];
    }

    const isIdCol = isSequentialIdColumn(col, numericVals, uniqueCount);
    const isMetric = isNumericType && !isIdCol && numericVals.length > 0;
    const isDimension =
      !isMetric &&
      (col.type === 'string' || col.type === 'date' || col.type === 'boolean') &&
      !ID_HEADER_RE.test(col.label.trim());

    return {
      key: col.key,
      label: col.label,
      inferredType: col.type,
      nonNullCount: nonNull.length,
      nullCount: values.length - nonNull.length,
      uniqueCount,
      min,
      max,
      sum,
      mean,
      isDimension,
      isMetric,
    };
  });
}

function getDateBucketFn(
  rows: Record<string, CellValue>[],
  dateCol: ColumnMeta,
): (row: Record<string, CellValue>) => string {
  const uniqueRaw = new Set<string>();
  let allFullDates = true;

  for (const r of rows) {
    const val = asLabel(r[dateCol.key]);
    uniqueRaw.add(val);
    if (!/^\d{4}-\d{2}-\d{2}/.test(val)) {
      allFullDates = false;
    }
  }

  // Group daily series > 16 distinct dates into YYYY-MM months for crisp chart readability
  if (allFullDates && uniqueRaw.size > 16) {
    return (row) => {
      const raw = asLabel(row[dateCol.key]);
      return /^\d{4}-\d{2}/.test(raw) ? raw.slice(0, 7) : raw;
    };
  }
  return (row) => asLabel(row[dateCol.key]);
}

function getRowMetricMagnitude(
  row: Record<string, CellValue>,
  metricKey: string | null,
  useAbs: boolean,
): number {
  if (!metricKey) {
    return 1;
  }
  const v = asNumber(row[metricKey]);
  return useAbs ? Math.abs(v) : v;
}

function aggregateByKey(
  rows: Record<string, CellValue>[],
  keyFn: (row: Record<string, CellValue>) => string,
  metricKey: string | null,
  useAbs = false,
): Array<[string, number]> {
  const map = new Map<string, number>();
  for (const r of rows) {
    const k = keyFn(r);
    const v = getRowMetricMagnitude(r, metricKey, useAbs);
    map.set(k, (map.get(k) ?? 0) + toCents(v));
  }
  return Array.from(map.entries()).map(([k, cents]) => [k, round2(fromCents(cents))]);
}

function bucketTopCategories(
  entries: Array<[string, number]>,
  maxBuckets: number,
): Array<[string, number]> {
  const sorted = [...entries].sort((a, b) => b[1] - a[1]);
  if (sorted.length <= maxBuckets) {
    return sorted;
  }
  const top = sorted.slice(0, maxBuckets - 1);
  const restCents = sorted
    .slice(maxBuckets - 1)
    .reduce((acc, [, v]) => acc + toCents(v), 0);
  if (restCents > 0) {
    top.push(['其他', round2(fromCents(restCents))]);
  }
  return top;
}

function buildMetrics(
  table: DataTable,
  profiles: ColumnProfile[],
  primaryMetric: ColumnMeta | undefined,
  secondaryMetric: ColumnMeta | undefined,
  primaryDim: ColumnMeta | undefined,
): MetricSummary[] {
  const rows = table.rows;
  const n = rows.length;
  const endRow = n + 1;
  const profileByKey = new Map(profiles.map((p) => [p.key, p]));

  if (!primaryMetric) {
    const dimProfile = primaryDim ? profileByKey.get(primaryDim.key) : undefined;
    return [
      {
        id: 'auto-metric-rows',
        label: '有效记录数',
        value: n,
        formattedValue: `${n.toLocaleString('en-US')} 条`,
        formula: `=COUNTA(A2:A${endRow})`,
      },
      {
        id: 'auto-metric-cols',
        label: '字段维度数',
        value: table.columns.length,
        formattedValue: `${table.columns.length} 列`,
        formula: `=COLUMNS(A1:${columnLetter(Math.max(table.columns.length - 1, 0))}1)`,
      },
      {
        id: 'auto-metric-unique',
        label: primaryDim ? `${primaryDim.label}去重数` : '清洗留痕数',
        value: dimProfile?.uniqueCount ?? table.auditLogs.length,
        formattedValue: `${(dimProfile?.uniqueCount ?? table.auditLogs.length).toLocaleString('en-US')} 项`,
        formula: primaryDim
          ? `=COUNTA(${columnLetter(primaryDim.originalIndex)}2:${columnLetter(primaryDim.originalIndex)}${endRow})`
          : `=ROWS(A2:A${endRow})`,
      },
      {
        id: 'auto-metric-audit',
        label: '清洗校准单元格',
        value: table.auditLogs.filter((l) => l.rule !== 'header_skip').length,
        formattedValue: `${table.auditLogs.filter((l) => l.rule !== 'header_skip').length} 处`,
        formula: `=COUNTIF(A2:A${endRow},"<>")`,
      },
    ];
  }

  const pLetter = columnLetter(primaryMetric.originalIndex);
  const pProf = profileByKey.get(primaryMetric.key);
  const pSum = pProf?.sum ?? 0;
  const pMean = pProf?.mean ?? 0;
  const pMax = typeof pProf?.max === 'number' ? pProf.max : 0;

  const metrics: MetricSummary[] = [
    {
      id: 'auto-metric-primary-sum',
      label: primaryMetric.type === 'percent' ? `均值${primaryMetric.label}` : `总${primaryMetric.label}`,
      value: primaryMetric.type === 'percent' ? round2(pMean * 100) : pSum,
      formattedValue: formatMetricValue(
        primaryMetric.type === 'percent' ? pMean : pSum,
        primaryMetric,
      ),
      formula:
        primaryMetric.type === 'percent'
          ? `=AVERAGE(${pLetter}2:${pLetter}${endRow})`
          : `=SUM(${pLetter}2:${pLetter}${endRow})`,
    },
    {
      id: 'auto-metric-primary-mean',
      label: `均单${primaryMetric.label}`,
      value: primaryMetric.type === 'percent' ? round2(pMean * 100) : pMean,
      formattedValue: formatMetricValue(pMean, primaryMetric),
      formula: `=AVERAGE(${pLetter}2:${pLetter}${endRow})`,
    },
  ];

  if (secondaryMetric) {
    const sLetter = columnLetter(secondaryMetric.originalIndex);
    const sProf = profileByKey.get(secondaryMetric.key);
    const sSum = sProf?.sum ?? 0;
    const sMean = sProf?.mean ?? 0;

    if (secondaryMetric.type === 'percent') {
      metrics.push({
        id: 'auto-metric-secondary',
        label: `平均${secondaryMetric.label}`,
        value: round2(sMean * 100),
        formattedValue: formatMetricValue(sMean, secondaryMetric),
        formula: `=AVERAGE(${sLetter}2:${sLetter}${endRow})`,
      });
      metrics.push({
        id: 'auto-metric-primary-max',
        label: `单条峰值${primaryMetric.label}`,
        value: pMax,
        formattedValue: formatMetricValue(pMax, primaryMetric),
        formula: `=MAX(${pLetter}2:${pLetter}${endRow})`,
        deltaPercent: 0,
      });
    } else if (
      primaryMetric.type === 'currency' &&
      secondaryMetric.type === 'currency' &&
      Math.abs(pSum) > 0 &&
      sSum >= 0 &&
      sSum <= Math.abs(pSum) * 1.2
    ) {
      const ratio = sSum / Math.abs(pSum);
      metrics.push({
        id: 'auto-metric-secondary',
        label: `总${secondaryMetric.label}`,
        value: sSum,
        formattedValue: formatMetricValue(sSum, secondaryMetric),
        formula: `=SUM(${sLetter}2:${sLetter}${endRow})`,
      });
      metrics.push({
        id: 'auto-metric-ratio',
        label: `${secondaryMetric.label}占比`,
        value: round2(ratio * 100),
        formattedValue: `${round2(ratio * 100).toFixed(1)}%`,
        formula: `=SUM(${sLetter}2:${sLetter}${endRow})/SUM(${pLetter}2:${pLetter}${endRow})`,
      });
    } else {
      metrics.push({
        id: 'auto-metric-secondary',
        label: `总${secondaryMetric.label}`,
        value: sSum,
        formattedValue: formatMetricValue(sSum, secondaryMetric),
        formula: `=SUM(${sLetter}2:${sLetter}${endRow})`,
      });
      metrics.push({
        id: 'auto-metric-primary-max',
        label: `单条峰值${primaryMetric.label}`,
        value: pMax,
        formattedValue: formatMetricValue(pMax, primaryMetric),
        formula: `=MAX(${pLetter}2:${pLetter}${endRow})`,
        deltaPercent: 0,
      });
    }
  } else {
    metrics.push({
      id: 'auto-metric-primary-max',
      label: `单条峰值${primaryMetric.label}`,
      value: pMax,
      formattedValue: formatMetricValue(pMax, primaryMetric),
      formula: `=MAX(${pLetter}2:${pLetter}${endRow})`,
      deltaPercent: 0,
    });
    metrics.push({
      id: 'auto-metric-row-count',
      label: '有效记录数',
      value: n,
      formattedValue: `${n.toLocaleString('en-US')} 条`,
      formula: `=COUNTA(A2:A${endRow})`,
    });
  }

  return metrics;
}

function buildSafeSankey(
  rows: Record<string, CellValue>[],
  layers: Array<{ label: string; getValue: (row: Record<string, CellValue>) => string }>,
  metricKey: string | null,
  unit: string,
): SankeyChartDataset {
  const effectiveLayers = layers.slice(0, 3);
  if (effectiveLayers.length < 2) {
    return { kind: 'sankey', nodes: [], links: [], unit };
  }

  // Filter rows to positive magnitudes (use abs when metric is predominantly negative)
  const rawVals = rows.map((r) => (metricKey ? asNumber(r[metricKey]) : 1));
  const positiveCount = rawVals.filter((v) => v > 0).length;
  const useAbs = positiveCount === 0 && rawVals.some((v) => v < 0);

  const flowRows: Array<{ labels: string[]; cents: number }> = [];
  for (let i = 0; i < rows.length; i++) {
    const val = useAbs ? Math.abs(rawVals[i]) : rawVals[i];
    const cents = toCents(val);
    if (cents <= 0) {
      continue;
    }
    flowRows.push({
      labels: effectiveLayers.map((l) => l.getValue(rows[i])),
      cents,
    });
  }

  if (flowRows.length === 0) {
    return { kind: 'sankey', nodes: [], links: [], unit };
  }

  // Bucket each layer to top 7 + "其他" to prevent unreadable spaghetti diagrams on big tables
  const allowedPerLayer: Array<Set<string>> = effectiveLayers.map((_, layerIdx) => {
    const totals = new Map<string, number>();
    for (const item of flowRows) {
      const name = item.labels[layerIdx];
      totals.set(name, (totals.get(name) ?? 0) + item.cents);
    }
    const sorted = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
    if (sorted.length <= 8) {
      return new Set(sorted.map(([k]) => k));
    }
    return new Set(sorted.slice(0, 7).map(([k]) => k));
  });

  const bucketedRows = flowRows.map((item) => ({
    cents: item.cents,
    labels: item.labels.map((name, layerIdx) =>
      allowedPerLayer[layerIdx].has(name) ? name : '其他',
    ),
  }));

  // Detect cross-layer duplicate node names and prefix colliding names to guarantee a DAG (zero cycles)
  const labelLayerUsage = new Map<string, Set<number>>();
  for (const item of bucketedRows) {
    item.labels.forEach((name, depth) => {
      let set = labelLayerUsage.get(name);
      if (!set) {
        set = new Set<number>();
        labelLayerUsage.set(name, set);
      }
      set.add(depth);
    });
  }

  const collidingNames = new Set<string>();
  for (const [name, depths] of labelLayerUsage.entries()) {
    if (depths.size > 1) {
      collidingNames.add(name);
    }
  }

  const resolveNodeName = (rawName: string, depth: number): string => {
    if (!collidingNames.has(rawName)) {
      return rawName;
    }
    return `${effectiveLayers[depth].label}:${rawName}`;
  };

  // Guarantee uniqueness even if two layer labels happened to produce the same prefixed string
  const layerNodeSets: Array<Set<string>> = effectiveLayers.map(() => new Set<string>());
  const edgeMaps: Array<Map<string, number>> = Array.from(
    { length: effectiveLayers.length - 1 },
    () => new Map<string, number>(),
  );

  for (const item of bucketedRows) {
    const resolved = item.labels.map((name, depth) => resolveNodeName(name, depth));
    for (let d = 0; d < resolved.length; d++) {
      layerNodeSets[d].add(resolved[d]);
    }
    for (let d = 0; d < resolved.length - 1; d++) {
      const key = `${resolved[d]}\u0000${resolved[d + 1]}`;
      edgeMaps[d].set(key, (edgeMaps[d].get(key) ?? 0) + item.cents);
    }
  }

  const nodes: SankeyNode[] = [];
  let colorIdx = 0;
  layerNodeSets.forEach((set, depth) => {
    for (const name of set) {
      nodes.push({
        name,
        depth,
        color: PALETTE[colorIdx++ % PALETTE.length],
      });
    }
  });

  const links: SankeyLink[] = [];
  for (const edgeMap of edgeMaps) {
    for (const [key, cents] of edgeMap.entries()) {
      if (cents <= 0) continue;
      const [source, target] = key.split('\u0000');
      links.push({
        source,
        target,
        value: round2(fromCents(cents)),
      });
    }
  }

  return {
    kind: 'sankey',
    nodes,
    links,
    unit,
  };
}

function buildSafeTreemap(
  rows: Record<string, CellValue>[],
  parentFn: (row: Record<string, CellValue>) => string,
  childFn: (row: Record<string, CellValue>) => string,
  metricKey: string | null,
  unit: string,
): TreemapChartDataset {
  const rawVals = rows.map((r) => (metricKey ? asNumber(r[metricKey]) : 1));
  const useAbs = rawVals.every((v) => v <= 0) && rawVals.some((v) => v < 0);

  const tree = new Map<string, Map<string, number>>();
  for (let i = 0; i < rows.length; i++) {
    const v = useAbs ? Math.abs(rawVals[i]) : rawVals[i];
    const cents = toCents(v);
    if (cents <= 0) continue;
    const p = parentFn(rows[i]);
    const c = childFn(rows[i]);
    let childMap = tree.get(p);
    if (!childMap) {
      childMap = new Map<string, number>();
      tree.set(p, childMap);
    }
    childMap.set(c, (childMap.get(c) ?? 0) + cents);
  }

  const nodes: TreemapNode[] = [];
  for (const [parentName, childMap] of tree.entries()) {
    const children: TreemapNode[] = [];
    let parentCents = 0;
    for (const [childName, cents] of childMap.entries()) {
      parentCents += cents;
      children.push({ name: childName, value: round2(fromCents(cents)) });
    }
    children.sort((a, b) => b.value - a.value);
    const trimmedChildren = children.slice(0, 12);
    nodes.push({
      name: parentName,
      value: round2(fromCents(parentCents)),
      children: trimmedChildren,
    });
  }

  nodes.sort((a, b) => b.value - a.value);
  return {
    kind: 'treemap',
    nodes: nodes.slice(0, 10),
    unit,
  };
}

function detectAnomalies(
  table: DataTable,
  primaryMetric: ColumnMeta | undefined,
  percentMetric: ColumnMeta | undefined,
  labelCols: ColumnMeta[],
): Array<Omit<FlagAnomalyEvent, 'id' | 'type'>> {
  const rows = table.rows;
  const candidates: Array<{
    score: number;
    anomaly: Omit<FlagAnomalyEvent, 'id' | 'type'>;
  }> = [];

  const describeRow = (rowIdx: number): string => {
    const row = rows[rowIdx];
    const parts = labelCols
      .slice(0, 2)
      .map((col) => asLabel(row[col.key]))
      .filter((s) => s !== '未分类');
    return parts.length > 0 ? `「${parts.join('·')}」` : `第 ${rowIdx + 1} 行`;
  };

  // 1. Statistical |x - mu| > 2 * sigma on primary metric
  if (primaryMetric && rows.length >= 4) {
    const pairs: Array<{ rowIdx: number; val: number }> = [];
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i][primaryMetric.key];
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        pairs.push({ rowIdx: i, val: raw });
      }
    }

    if (pairs.length >= 4) {
      const mean = pairs.reduce((s, p) => s + p.val, 0) / pairs.length;
      const variance =
        pairs.reduce((s, p) => s + (p.val - mean) * (p.val - mean), 0) /
        pairs.length;
      const sigma = Math.sqrt(variance);

      if (sigma > 1e-9) {
        for (const { rowIdx, val } of pairs) {
          const z = (val - mean) / sigma;
          if (Math.abs(z) > 2) {
            const dirText = z > 0 ? '显著高于均值' : '显著低于均值';
            const sign = z > 0 ? '+' : '';
            candidates.push({
              score: Math.abs(z) * 10,
              anomaly: {
                rowIndex: rowIdx,
                columnKey: primaryMetric.key,
                value: val,
                reason: `${describeRow(rowIdx)}${primaryMetric.label}为 ${formatMetricValue(val, primaryMetric)}，${dirText} ${formatMetricValue(mean, primaryMetric)}（偏离 ${sign}${z.toFixed(2)}σ），建议重点复核。`,
              },
            });
          }
        }
      }
    }
  }

  // 2. Negative percent drops (< -10%)
  if (percentMetric) {
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i][percentMetric.key];
      if (typeof raw === 'number' && Number.isFinite(raw) && raw < -0.1) {
        const pctStr = `${round2(raw * 100).toFixed(1)}%`;
        candidates.push({
          score: Math.abs(raw) * 100,
          anomaly: {
            rowIndex: i,
            columnKey: percentMetric.key,
            value: raw,
            reason: `${describeRow(i)}${percentMetric.label}跌至 ${pctStr}（低于 -10% 预警线），存在明显负向波动风险。`,
          },
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const picked: Array<Omit<FlagAnomalyEvent, 'id' | 'type'>> = [];
  const seenKeys = new Set<string>();
  for (const item of candidates) {
    const key = `${item.anomaly.rowIndex}:${item.anomaly.columnKey}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    picked.push(item.anomaly);
    if (picked.length >= 3) break;
  }

  return picked;
}

function sampleCleanAuditLogs(
  table: DataTable,
  maxSamples = 8,
): CleanAuditEntry[] {
  const validColKeys = new Set(table.columns.map((c) => c.key));
  const cellLogs = table.auditLogs.filter(
    (log) =>
      log.rule !== 'header_skip' &&
      validColKeys.has(log.columnKey) &&
      log.rowIndex >= 0 &&
      log.rowIndex < table.rows.length,
  );

  if (cellLogs.length <= maxSamples) {
    return cellLogs;
  }

  // Prioritize diverse rules first, then evenly spaced samples
  const selected: CleanAuditEntry[] = [];
  const selectedIdx = new Set<number>();
  const seenRules = new Set<string>();

  for (let i = 0; i < cellLogs.length && selected.length < maxSamples; i++) {
    if (!seenRules.has(cellLogs[i].rule)) {
      seenRules.add(cellLogs[i].rule);
      selected.push(cellLogs[i]);
      selectedIdx.add(i);
    }
  }

  const remaining = maxSamples - selected.length;
  if (remaining > 0) {
    const step = cellLogs.length / remaining;
    for (let k = 0; k < remaining; k++) {
      const idx = Math.min(Math.floor(k * step), cellLogs.length - 1);
      if (!selectedIdx.has(idx)) {
        selected.push(cellLogs[idx]);
        selectedIdx.add(idx);
      }
    }
  }

  // Fill any leftover slots sequentially if indices collided
  for (let i = 0; i < cellLogs.length && selected.length < maxSamples; i++) {
    if (!selectedIdx.has(i)) {
      selected.push(cellLogs[i]);
      selectedIdx.add(i);
    }
  }

  return selected.sort((a, b) => a.rowIndex - b.rowIndex);
}

function buildSwarmEvents(
  table: DataTable,
  metrics: MetricSummary[],
  anomalies: Array<Omit<FlagAnomalyEvent, 'id' | 'type'>>,
  charts: ChartSpec[],
): SwarmEvent[] {
  const colLabelMap = new Map(table.columns.map((c) => [c.key, c.label]));
  const sampledAudits = sampleCleanAuditLogs(table, 8);
  const events: SwarmEvent[] = [];
  let seq = 1;
  let elapsed = 0;

  for (const log of sampledAudits) {
    const durationMs = 400;
    const colLabel = colLabelMap.get(log.columnKey) ?? log.columnKey;
    events.push({
      id: `evt-${seq++}`,
      type: 'CLEAN_CELL',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#10b981',
      cursorCount: 4,
      label: `清洗第 ${log.rowIndex + 1} 行「${colLabel}」`,
      rowIndex: log.rowIndex,
      columnKey: log.columnKey,
      rawValue: log.rawValue,
      cleanedValue: log.cleanedValue,
      rule: log.rule,
    });
    elapsed += durationMs;
  }

  for (const metric of metrics) {
    const durationMs = 440;
    events.push({
      id: `evt-${seq++}`,
      type: 'CALC_METRIC',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#2563eb',
      cursorCount: 5,
      metricId: metric.id,
      label: `${metric.label} = ${metric.formattedValue}`,
      value: metric.value,
      formula: metric.formula,
    });
    elapsed += durationMs;
  }

  for (const anomaly of anomalies) {
    const durationMs = 540;
    events.push({
      id: `evt-${seq++}`,
      type: 'FLAG_ANOMALY',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#f97316',
      cursorCount: 4,
      label: `异动预警：第 ${anomaly.rowIndex + 1} 行`,
      ...anomaly,
    });
    elapsed += durationMs;
  }

  const act2Charts = charts.filter((c) => (c.act ?? 2) === 2);
  const act3Charts = charts.filter((c) => c.act === 3);

  act2Charts.forEach((chart, idx) => {
    const durationMs = 640;
    events.push({
      id: `evt-${seq++}`,
      type: 'DRAW_CHART',
      act: 2,
      timestamp: elapsed,
      durationMs,
      cursorColor: PALETTE[idx % PALETTE.length],
      cursorCount: 8,
      label: `绘制 ${chart.title}`,
      chartId: chart.id,
      chartKind: chart.kind,
      title: chart.title,
    });
    elapsed += durationMs;
  });

  act3Charts.forEach((chart, idx) => {
    const durationMs = 660;
    events.push({
      id: `evt-${seq++}`,
      type: 'DRAW_CHART',
      act: 3,
      timestamp: elapsed,
      durationMs,
      cursorColor: PALETTE[(idx + 4) % PALETTE.length],
      cursorCount: 10,
      label: `构建 ${chart.title}`,
      chartId: chart.id,
      chartKind: chart.kind,
      title: chart.title,
    });
    elapsed += durationMs;
  });

  return events;
}

/**
 * Deterministically profile any cleaned DataTable and synthesize a complete DashboardSpec
 * (KPIs, Act 2 & Act 3 BI charts, 2-column graceful fallback, anomalies, and 3-act SwarmEvents).
 */
export function buildDashboardFromTable(table: DataTable): DashboardSpec {
  const profiles = profileColumns(table);
  const colByKey = new Map(table.columns.map((c) => [c.key, c]));
  const profileByKey = new Map(profiles.map((p) => [p.key, p]));

  // 1. Rank metric columns (currency > number > percent, avoiding ID/sequence columns)
  const metricProfiles = profiles.filter((p) => p.isMetric);
  const rankMetricType = (t: ColumnProfile['inferredType']): number => {
    if (t === 'currency') return 3;
    if (t === 'number') return 2;
    if (t === 'percent') return 1;
    return 0;
  };

  const sortedMetrics = [...metricProfiles].sort((a, b) => {
    const typeDiff = rankMetricType(b.inferredType) - rankMetricType(a.inferredType);
    if (typeDiff !== 0) return typeDiff;
    const sumDiff = Math.abs(b.sum ?? 0) - Math.abs(a.sum ?? 0);
    if (sumDiff !== 0) return sumDiff;
    return (colByKey.get(a.key)?.originalIndex ?? 0) - (colByKey.get(b.key)?.originalIndex ?? 0);
  });

  const primaryMetric = sortedMetrics[0] ? colByKey.get(sortedMetrics[0].key) : undefined;
  const secondaryMetric = sortedMetrics[1] ? colByKey.get(sortedMetrics[1].key) : undefined;
  const thirdMetric = sortedMetrics[2] ? colByKey.get(sortedMetrics[2].key) : undefined;
  const percentMetric = table.columns.find((c) => c.type === 'percent');

  // 2. Identify date dimension & categorical dimensions (prefer uniqueCount 2..30)
  const dateCol =
    table.columns.find(
      (c) => c.type === 'date' && (profileByKey.get(c.key)?.uniqueCount ?? 0) >= 2,
    ) ?? table.columns.find((c) => c.type === 'date');

  const rawCatDims = profiles
    .filter((p) => p.isDimension && p.inferredType !== 'date')
    .sort((a, b) => {
      const score = (u: number): number => {
        if (u >= 2 && u <= 12) return 300 - Math.abs(u - 6);
        if (u > 12 && u <= 30) return 200 - u;
        if (u > 30) return 100 - Math.min(u, 99);
        return 10;
      };
      const diff = score(b.uniqueCount) - score(a.uniqueCount);
      if (diff !== 0) return diff;
      return (colByKey.get(a.key)?.originalIndex ?? 0) - (colByKey.get(b.key)?.originalIndex ?? 0);
    })
    .map((p) => colByKey.get(p.key))
    .filter((c): c is ColumnMeta => Boolean(c));

  const catDims =
    rawCatDims.length > 0
      ? rawCatDims
      : table.columns.filter(
          (c) =>
            c.key !== primaryMetric?.key &&
            c.key !== dateCol?.key &&
            (c.type === 'string' || c.type === 'boolean'),
        );

  const primaryDim = catDims[0] ?? dateCol ?? table.columns[0];
  const metricKey = primaryMetric?.key ?? null;
  const metricUnit = unitForColumn(primaryMetric);
  const metricLabel = primaryMetric?.label ?? '记录数';

  // Determine if values are predominantly negative (e.g. outflow ledger with -¥ values)
  const rawPrimaryVals = table.rows.map((r) => (metricKey ? asNumber(r[metricKey]) : 1));
  const useAbsForShare =
    rawPrimaryVals.every((v) => v <= 0) && rawPrimaryVals.some((v) => v < 0);

  // 3. Determine 2-column graceful degradation mode
  const totalDimCount = catDims.length + (dateCol ? 1 : 0);
  const degradedTwoColumnMode =
    table.columns.length <= 2 || (totalDimCount <= 1 && sortedMetrics.length <= 1);

  // 4. Build KPIs
  const metrics = buildMetrics(
    table,
    profiles,
    primaryMetric,
    secondaryMetric,
    primaryDim,
  );

  const charts: ChartSpec[] = [];

  if (degradedTwoColumnMode) {
    // Graceful 2-column convergence: Donut share + Distribution bar + Top ranking bar (zero empty charts, zero NaN)
    const dimCol = primaryDim;
    const dimFn =
      dimCol.type === 'date'
        ? getDateBucketFn(table.rows, dimCol)
        : (r: Record<string, CellValue>) => asLabel(r[dimCol.key]);

    const aggAll = aggregateByKey(table.rows, dimFn, metricKey, useAbsForShare);
    const positiveAgg = aggAll.filter(([, v]) => v > 0);
    const pieEntries = bucketTopCategories(
      positiveAgg.length > 0
        ? positiveAgg
        : aggAll.map(([k, v]) => [k, Math.abs(v) || 1]),
      8,
    );
    const pieTotal = pieEntries.reduce((s, [, v]) => s + v, 0);
    const top1Share = pieTotal > 0 && pieEntries.length > 0 ? (pieEntries[0][1] / pieTotal) * 100 : 0;

    const donutDataset: PieChartDataset = {
      kind: 'pie',
      donut: true,
      unit: metricUnit,
      centerLabel: pieEntries[0] ? `${pieEntries[0][0]}占比` : '主项占比',
      centerValue: `${round2(top1Share).toFixed(1)}%`,
      slices: pieEntries.map(([name, value], idx) => ({
        name,
        value: round2(value),
        color: PALETTE[idx % PALETTE.length],
      })),
    };

    const barEntries =
      dimCol.type === 'date'
        ? [...aggAll].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 16)
        : bucketTopCategories(aggAll, 12);

    const distBarDataset: BarChartDataset = {
      kind: 'bar',
      unit: metricUnit,
      categories: barEntries.map(([name]) => name),
      series: [
        {
          name: metricLabel,
          values: barEntries.map(([, v]) => round2(v)),
          color: '#2563eb',
        },
      ],
    };

    const topRankEntries = [...aggAll]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);

    const topBarDataset: BarChartDataset = {
      kind: 'bar',
      horizontal: true,
      unit: metricUnit,
      categories: topRankEntries.map(([name]) => name),
      series: [
        {
          name: metricLabel,
          values: topRankEntries.map(([, v]) => round2(v)),
          color: '#2563eb',
        },
      ],
    };

    charts.push(
      {
        id: 'auto-2col-donut',
        act: 2,
        kind: 'pie',
        title: `${dimCol.label}占比结构环图`,
        subtitle: `极简模式自适应收敛 · 按${metricLabel}占比`,
        dimensionKey: dimCol.key,
        metricKeys: metricKey ? [metricKey] : [],
        dataset: donutDataset,
      },
      {
        id: 'auto-2col-bar',
        act: 2,
        kind: 'bar',
        title: `${dimCol.label} × ${metricLabel} 分布柱图`,
        subtitle: `共 ${aggAll.length} 项确定性汇总`,
        dimensionKey: dimCol.key,
        metricKeys: metricKey ? [metricKey] : [],
        dataset: distBarDataset,
      },
      {
        id: 'auto-2col-topbar',
        act: 3,
        kind: 'bar',
        title: `Top ${topRankEntries.length} ${dimCol.label}排行`,
        subtitle: `按${metricLabel}降序排列`,
        dimensionKey: dimCol.key,
        metricKeys: metricKey ? [metricKey] : [],
        dataset: topBarDataset,
      },
    );
  } else {
    // Standard Multi-Dimensional BI Dashboard (Act 2: 4 charts, Act 3: 4 charts)
    const dim0 = catDims[0] ?? dateCol ?? table.columns[0];
    const dim1 = catDims[1] ?? (dateCol && dateCol.key !== dim0.key ? dateCol : undefined);
    const dim2 = catDims[2];

    const dateFn = dateCol ? getDateBucketFn(table.rows, dateCol) : null;
    const dim0Fn =
      dim0.type === 'date' && dateFn
        ? dateFn
        : (r: Record<string, CellValue>) => asLabel(r[dim0.key]);
    const dim1Fn = dim1
      ? dim1.type === 'date' && dateFn
        ? dateFn
        : (r: Record<string, CellValue>) => asLabel(r[dim1.key])
      : null;

    // --- Act 2 Chart 1: Trend Line (Date axis preferred, else dim0) ---
    const lineAxisCol = dateCol ?? dim0;
    const lineAxisFn = dateFn ?? dim0Fn;
    const lineAggPrimary = aggregateByKey(table.rows, lineAxisFn, metricKey, false);
    const orderedLineCats =
      dateCol !== undefined
        ? [...lineAggPrimary].sort((a, b) => a[0].localeCompare(b[0])).slice(-24)
        : bucketTopCategories(lineAggPrimary, 12);
    const lineCatNames = orderedLineCats.map(([c]) => c);

    const lineSeries: LineChartDataset['series'] = [
      {
        name: metricLabel,
        values: orderedLineCats.map(([, v]) => round2(v)),
        color: '#2563eb',
        area: true,
        smooth: true,
      },
    ];

    if (
      secondaryMetric &&
      secondaryMetric.type === primaryMetric?.type &&
      secondaryMetric.type !== 'percent'
    ) {
      const secMap = new Map(
        aggregateByKey(table.rows, lineAxisFn, secondaryMetric.key, false),
      );
      lineSeries.push({
        name: secondaryMetric.label,
        values: lineCatNames.map((c) => round2(secMap.get(c) ?? 0)),
        color: '#10b981',
        area: true,
        smooth: true,
      });
    }

    const act2Line: LineChartDataset = {
      kind: 'line',
      categories: lineCatNames,
      unit: metricUnit,
      series: lineSeries,
    };

    charts.push({
      id: 'auto-act2-line',
      act: 2,
      kind: 'line',
      title: `${lineAxisCol.label} · ${metricLabel}趋势走势`,
      subtitle: `${lineCatNames.length} 个区间确定性聚合`,
      dimensionKey: lineAxisCol.key,
      metricKeys:
        lineSeries.length > 1 && secondaryMetric && metricKey
          ? [metricKey, secondaryMetric.key]
          : metricKey
            ? [metricKey]
            : [],
      dataset: act2Line,
    });

    // --- Act 2 Chart 2: Bubble Scatter (>=2 metrics) or Secondary Dimension Bar ---
    if (primaryMetric && secondaryMetric) {
      const xCol = secondaryMetric;
      const yCol = thirdMetric ?? primaryMetric;
      const sizeCol = primaryMetric;

      // Aggregate by (dim0, dim1) if table is large (>80 rows) so scatter stays crisp
      const points: ScatterChartDataset['points'] = [];
      if (table.rows.length <= 80) {
        table.rows.forEach((r, idx) => {
          const x = asNumber(r[xCol.key]);
          const y = asNumber(r[yCol.key]);
          const size = Math.abs(asNumber(r[sizeCol.key])) || 1;
          const group = dim0Fn(r);
          const nameParts = [
            dateFn ? dateFn(r) : '',
            group,
            dim1Fn && dim1?.key !== dateCol?.key ? dim1Fn(r) : '',
          ].filter(Boolean);
          points.push({
            name: nameParts.join(' · ') || `记录 #${idx + 1}`,
            group,
            x: round2(x),
            y: round2(y),
            size: round2(size),
          });
        });
      } else {
        const grouped = new Map<
          string,
          { group: string; xSum: number; ySum: number; sizeSum: number; count: number }
        >();
        for (const r of table.rows) {
          const g = dim0Fn(r);
          const sub = dim1Fn ? dim1Fn(r) : '全部';
          const key = `${g} · ${sub}`;
          const cur = grouped.get(key) ?? {
            group: g,
            xSum: 0,
            ySum: 0,
            sizeSum: 0,
            count: 0,
          };
          cur.xSum += asNumber(r[xCol.key]);
          cur.ySum += asNumber(r[yCol.key]);
          cur.sizeSum += Math.abs(asNumber(r[sizeCol.key]));
          cur.count++;
          grouped.set(key, cur);
        }
        for (const [name, g] of Array.from(grouped.entries()).slice(0, 80)) {
          points.push({
            name,
            group: g.group,
            x: round2(xCol.type === 'percent' ? g.xSum / g.count : g.xSum),
            y: round2(yCol.type === 'percent' ? g.ySum / g.count : yCol.key === sizeCol.key ? g.ySum : g.ySum / g.count),
            size: round2(g.sizeSum || 1),
          });
        }
      }

      const act2Scatter: ScatterChartDataset = {
        kind: 'scatter',
        xLabel: xCol.label,
        yLabel: yCol.label,
        sizeLabel: sizeCol.label,
        xUnit: unitForColumn(xCol),
        yUnit: unitForColumn(yCol),
        points,
      };

      charts.push({
        id: 'auto-act2-scatter',
        act: 2,
        kind: 'scatter',
        title: `${xCol.label} × ${yCol.label} 效率气泡`,
        subtitle: `气泡面积映射 ${sizeCol.label}`,
        dimensionKey: dim0.key,
        metricKeys: [xCol.key, yCol.key, sizeCol.key],
        dataset: act2Scatter,
      });
    } else {
      const barCol = dim1 && dim1.key !== lineAxisCol.key ? dim1 : dim0;
      const barFn = barCol.key === dim1?.key && dim1Fn ? dim1Fn : dim0Fn;
      const barAgg = bucketTopCategories(
        aggregateByKey(table.rows, barFn, metricKey, useAbsForShare),
        10,
      );
      const act2DistBar: BarChartDataset = {
        kind: 'bar',
        unit: metricUnit,
        categories: barAgg.map(([k]) => k),
        series: [
          {
            name: metricLabel,
            values: barAgg.map(([, v]) => round2(v)),
            color: '#0ea5e9',
          },
        ],
      };
      charts.push({
        id: 'auto-act2-bar',
        act: 2,
        kind: 'bar',
        title: `${barCol.label} · ${metricLabel}分布对比`,
        subtitle: `按${barCol.label}维度确定性聚合`,
        dimensionKey: barCol.key,
        metricKeys: metricKey ? [metricKey] : [],
        dataset: act2DistBar,
      });
    }

    // --- Act 2 Chart 3: Stacked Bar (X = date or dim0, Stack = dim0 or dim1) ---
    const stackXCol = dateCol ?? dim0;
    const stackXFn = dateFn ?? dim0Fn;
    const stackSeriesCol =
      dateCol && dim0.key !== dateCol.key ? dim0 : dim1 ?? dim0;
    const stackSeriesFn =
      stackSeriesCol.key === dim0.key ? dim0Fn : dim1Fn ?? dim0Fn;

    const stackXOrdered =
      stackXCol.type === 'date'
        ? aggregateByKey(table.rows, stackXFn, metricKey, useAbsForShare)
            .sort((a, b) => a[0].localeCompare(b[0]))
            .slice(-16)
            .map(([k]) => k)
        : bucketTopCategories(
            aggregateByKey(table.rows, stackXFn, metricKey, useAbsForShare),
            10,
          ).map(([k]) => k);

    const stackSeriesNames = bucketTopCategories(
      aggregateByKey(table.rows, stackSeriesFn, metricKey, useAbsForShare),
      6,
    ).map(([k]) => k);
    const allowedSeriesSet = new Set(
      stackSeriesNames.filter((n) => n !== '其他'),
    );

    const stackCellMap = new Map<string, number>();
    for (const r of table.rows) {
      const xVal = stackXFn(r);
      const rawS = stackSeriesFn(r);
      const sVal =
        allowedSeriesSet.has(rawS) || !stackSeriesNames.includes('其他')
          ? rawS
          : '其他';
      const v = getRowMetricMagnitude(r, metricKey, useAbsForShare);
      const key = `${xVal}\u0000${sVal}`;
      stackCellMap.set(key, (stackCellMap.get(key) ?? 0) + toCents(v));
    }

    const act2Stacked: BarChartDataset = {
      kind: 'bar',
      stacked: true,
      unit: metricUnit,
      categories: stackXOrdered,
      series: stackSeriesNames.map((sName, idx) => ({
        name: sName,
        stack: 'total',
        color: PALETTE[idx % PALETTE.length],
        values: stackXOrdered.map((xName) =>
          round2(fromCents(stackCellMap.get(`${xName}\u0000${sName}`) ?? 0)),
        ),
      })),
    };

    charts.push({
      id: 'auto-act2-stacked',
      act: 2,
      kind: 'bar',
      title: `${stackSeriesCol.label}贡献堆叠结构`,
      subtitle: `按 ${stackXCol.label} × ${stackSeriesCol.label} 拆解`,
      dimensionKey: stackXCol.key,
      secondaryDimensionKey: stackSeriesCol.key,
      metricKeys: metricKey ? [metricKey] : [],
      dataset: act2Stacked,
    });

    // --- Act 2 Chart 4: 2-Level Nested Treemap ---
    const treeParentCol = dim0;
    const treeChildCol = dim1 ?? (dateCol && dateCol.key !== dim0.key ? dateCol : dim0);
    const treeParentFn = dim0Fn;
    const treeChildFn =
      treeChildCol.key === dim1?.key && dim1Fn
        ? dim1Fn
        : treeChildCol.key === dateCol?.key && dateFn
          ? dateFn
          : dim0Fn;

    const act2Treemap = buildSafeTreemap(
      table.rows,
      treeParentFn,
      treeChildFn,
      metricKey,
      metricUnit,
    );

    charts.push({
      id: 'auto-act2-treemap',
      act: 2,
      kind: 'treemap',
      title: `${treeParentCol.label} → ${treeChildCol.label} 嵌套树图`,
      subtitle: `面积精准对应 ${metricLabel} 汇总占比`,
      dimensionKey: treeParentCol.key,
      secondaryDimensionKey: treeChildCol.key,
      metricKeys: metricKey ? [metricKey] : [],
      dataset: act2Treemap,
    });

    // --- Act 3 Chart 5: Heatmap Matrix ---
    const heatXCol = dim1 ?? dateCol ?? dim0;
    const heatYCol = dim0.key !== heatXCol.key ? dim0 : dateCol ?? dim0;
    const heatXFn =
      heatXCol.key === dim1?.key && dim1Fn
        ? dim1Fn
        : heatXCol.key === dateCol?.key && dateFn
          ? dateFn
          : dim0Fn;
    const heatYFn =
      heatYCol.key === dim0.key
        ? dim0Fn
        : heatYCol.key === dateCol?.key && dateFn
          ? dateFn
          : dim1Fn ?? dim0Fn;

    const heatXLabels = (
      heatXCol.type === 'date'
        ? aggregateByKey(table.rows, heatXFn, metricKey, useAbsForShare)
            .sort((a, b) => a[0].localeCompare(b[0]))
            .slice(-8)
        : bucketTopCategories(
            aggregateByKey(table.rows, heatXFn, metricKey, useAbsForShare),
            8,
          )
    ).map(([k]) => k);

    const heatYLabels = bucketTopCategories(
      aggregateByKey(table.rows, heatYFn, metricKey, useAbsForShare),
      8,
    ).map(([k]) => k);

    const heatXIdx = new Map(heatXLabels.map((l, i) => [l, i]));
    const heatYIdx = new Map(heatYLabels.map((l, i) => [l, i]));
    const heatSum = new Map<string, number>();

    for (const r of table.rows) {
      const xl = heatXFn(r);
      const yl = heatYFn(r);
      const xi = heatXIdx.get(xl) ?? heatXIdx.get('其他');
      const yi = heatYIdx.get(yl) ?? heatYIdx.get('其他');
      if (xi === undefined || yi === undefined) continue;
      const v = getRowMetricMagnitude(r, metricKey, useAbsForShare);
      const k = `${xi}:${yi}`;
      heatSum.set(k, (heatSum.get(k) ?? 0) + toCents(v));
    }

    const heatCells: Array<[number, number, number]> = [];
    let heatMin = Infinity;
    let heatMax = -Infinity;
    for (let xi = 0; xi < heatXLabels.length; xi++) {
      for (let yi = 0; yi < heatYLabels.length; yi++) {
        const val = round2(fromCents(heatSum.get(`${xi}:${yi}`) ?? 0));
        heatCells.push([xi, yi, val]);
        if (val < heatMin) heatMin = val;
        if (val > heatMax) heatMax = val;
      }
    }

    const act3Heatmap: HeatmapChartDataset = {
      kind: 'heatmap',
      xLabels: heatXLabels,
      yLabels: heatYLabels,
      cells: heatCells,
      min: Number.isFinite(heatMin) ? heatMin : 0,
      max: Number.isFinite(heatMax) ? heatMax : 0,
      unit: metricUnit,
    };

    charts.push({
      id: 'auto-act3-heatmap',
      act: 3,
      kind: 'heatmap',
      title: `${heatYCol.label} × ${heatXCol.label} 热力矩阵`,
      subtitle: `定位高产核心区间与薄弱洼地`,
      dimensionKey: heatXCol.key,
      secondaryDimensionKey: heatYCol.key,
      metricKeys: metricKey ? [metricKey] : [],
      dataset: act3Heatmap,
    });

    // --- Act 3 Chart 6: Center Index Donut ---
    const donutAgg = aggregateByKey(table.rows, dim0Fn, metricKey, useAbsForShare);
    const positiveDonut = donutAgg.filter(([, v]) => v > 0);
    const donutEntries = bucketTopCategories(
      positiveDonut.length > 0
        ? positiveDonut
        : donutAgg.map(([k, v]) => [k, Math.abs(v) || 1]),
      6,
    );
    const donutTotal = donutEntries.reduce((s, [, v]) => s + v, 0);
    const top1Share =
      donutTotal > 0 && donutEntries.length > 0
        ? (donutEntries[0][1] / donutTotal) * 100
        : 0;

    const ratioMetric = metrics.find((m) => m.id === 'auto-metric-ratio');
    const act3Donut: PieChartDataset = {
      kind: 'pie',
      donut: true,
      unit: metricUnit,
      centerLabel: ratioMetric
        ? ratioMetric.label
        : donutEntries[0]
          ? `${donutEntries[0][0]}占比`
          : '头部占比',
      centerValue: ratioMetric
        ? ratioMetric.formattedValue
        : `${round2(top1Share).toFixed(1)}%`,
      slices: donutEntries.map(([name, value], idx) => ({
        name,
        value: round2(value),
        color: PALETTE[idx % PALETTE.length],
      })),
    };

    charts.push({
      id: 'auto-act3-donut',
      act: 3,
      kind: 'pie',
      title: `${dim0.label}占比与核心指数`,
      subtitle: `中心大字实时锁定关键比率`,
      dimensionKey: dim0.key,
      metricKeys: metricKey ? [metricKey] : [],
      dataset: act3Donut,
    });

    // --- Act 3 Chart 7: 2~3 Layer Sankey (anti-cycle & 100% flow conservation) ---
    const sankeyLayers: Array<{
      label: string;
      getValue: (r: Record<string, CellValue>) => string;
    }> = [];

    if (catDims.length >= 3 && dim2) {
      sankeyLayers.push(
        { label: dim0.label, getValue: dim0Fn },
        { label: dim1!.label, getValue: dim1Fn! },
        { label: dim2.label, getValue: (r) => asLabel(r[dim2.key]) },
      );
    } else if (catDims.length >= 2 && dim1 && dim1Fn) {
      if (dateCol && dateFn) {
        sankeyLayers.push(
          { label: dateCol.label, getValue: dateFn },
          { label: dim0.label, getValue: dim0Fn },
          { label: dim1.label, getValue: dim1Fn },
        );
      } else {
        sankeyLayers.push(
          { label: dim0.label, getValue: dim0Fn },
          { label: dim1.label, getValue: dim1Fn },
        );
      }
    } else if (dateCol && dateFn && dim0.key !== dateCol.key) {
      sankeyLayers.push(
        { label: dateCol.label, getValue: dateFn },
        { label: dim0.label, getValue: dim0Fn },
      );
    }

    const act3Sankey = buildSafeSankey(table.rows, sankeyLayers, metricKey, metricUnit);
    if (act3Sankey.nodes.length > 0 && act3Sankey.links.length > 0) {
      charts.push({
        id: 'auto-act3-sankey',
        act: 3,
        kind: 'sankey',
        title: `${sankeyLayers.map((l) => l.label).join(' → ')} 流向桑基图`,
        subtitle: `跨层防环保护 · 边权 100% 守恒`,
        dimensionKey: dim0.key,
        secondaryDimensionKey: dim1?.key,
        metricKeys: metricKey ? [metricKey] : [],
        dataset: act3Sankey,
      });
    }

    // --- Act 3 Chart 8: Top Ranking Horizontal Bar ---
    const useCombo =
      dim1 !== undefined &&
      dim1Fn !== null &&
      dim1.key !== dateCol?.key &&
      (profileByKey.get(dim0.key)?.uniqueCount ?? 0) <= 5;
    const rankFn = useCombo
      ? (r: Record<string, CellValue>) => `${dim0Fn(r)}·${dim1Fn!(r)}`
      : dim0Fn;

    const topRankEntries = aggregateByKey(table.rows, rankFn, metricKey, useAbsForShare)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    const act3TopBar: BarChartDataset = {
      kind: 'bar',
      horizontal: true,
      unit: metricUnit,
      categories: topRankEntries.map(([k]) => k),
      series: [
        {
          name: metricLabel,
          values: topRankEntries.map(([, v]) => round2(v)),
          color: '#2563eb',
        },
      ],
    };

    charts.push({
      id: 'auto-act3-topbar',
      act: 3,
      kind: 'bar',
      title: `Top ${topRankEntries.length} ${useCombo ? `${dim0.label}·${dim1!.label}` : dim0.label}排行`,
      subtitle: `按${metricLabel}降序排列`,
      dimensionKey: dim0.key,
      metricKeys: metricKey ? [metricKey] : [],
      dataset: act3TopBar,
    });
  }

  // 5. Deterministic Anomaly Detection
  const labelCols = [dimOrFallback(catDims[0], dateCol), catDims[1]].filter(
    (c): c is ColumnMeta => Boolean(c),
  );
  const anomalies = detectAnomalies(table, primaryMetric, percentMetric, labelCols);

  // 6. Build 3-Act SwarmEvent[] choreography
  const events = buildSwarmEvents(table, metrics, anomalies, charts);

  const cleanBaseName = table.sourceName.replace(/\.(csv|tsv|txt|xlsx)$/i, '');
  return {
    title: `${cleanBaseName} · 智能看板`,
    sourceName: table.sourceName,
    rowCount: table.rows.length,
    columnCount: table.columns.length,
    profiles,
    metrics,
    charts,
    events,
    degradedTwoColumnMode,
  };
}

function dimOrFallback(
  dim: ColumnMeta | undefined,
  fallback: ColumnMeta | undefined,
): ColumnMeta | undefined {
  return dim ?? fallback;
}
