/**
 * Deterministic Preset Engine (Pure TS, zero DOM/Window/Canvas dependencies).
 * All KPI metrics, chart datasets (Act 2 & Act 3), and Sankey flow matrices
 * are deterministically aggregated directly from table.rows.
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
  PresetBundle,
  PresetId,
  SankeyChartDataset,
  SankeyLink,
  SankeyNode,
  ScatterChartDataset,
  SwarmEvent,
  TreemapChartDataset,
  TreemapNode,
} from './types';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function asNumber(value: CellValue | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function asString(value: CellValue | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function formatCurrency(value: number): string {
  return `¥${Math.round(value).toLocaleString('en-US')}`;
}

function formatCurrency2(value: number): string {
  return `¥${round2(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPercent(ratio: number): string {
  return `${round2(ratio * 100).toFixed(1)}%`;
}

function uniqueOrdered(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

function buildProfiles(
  columns: ColumnMeta[],
  rows: Record<string, CellValue>[],
): ColumnProfile[] {
  return columns.map((col) => {
    const values = rows.map((r) => r[col.key]);
    const nonNull = values.filter((v) => v !== null && v !== undefined && v !== '');
    const numericVals = nonNull.filter((v): v is number => typeof v === 'number');
    const isNumericCol =
      col.type === 'number' || col.type === 'currency' || col.type === 'percent';

    let min: number | string | undefined;
    let max: number | string | undefined;
    let sum: number | undefined;
    let mean: number | undefined;

    if (isNumericCol && numericVals.length > 0) {
      min = Math.min(...numericVals);
      max = Math.max(...numericVals);
      sum = round2(numericVals.reduce((acc, v) => acc + v, 0));
      mean = round2(sum / numericVals.length);
    } else if (nonNull.length > 0) {
      const strs = nonNull.map((v) => String(v)).sort();
      min = strs[0];
      max = strs[strs.length - 1];
    }

    return {
      key: col.key,
      label: col.label,
      inferredType: col.type,
      nonNullCount: nonNull.length,
      nullCount: values.length - nonNull.length,
      uniqueCount: new Set(nonNull.map((v) => String(v))).size,
      min,
      max,
      sum,
      mean,
      isDimension: !isNumericCol,
      isMetric: isNumericCol,
    };
  });
}

function buildTreemap2Level(
  rows: Record<string, CellValue>[],
  parentKey: string,
  childKey: string,
  metricKey: string,
  unit: string,
): TreemapChartDataset {
  const tree = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const p = asString(row[parentKey]);
    const c = asString(row[childKey]);
    const v = asNumber(row[metricKey]);
    let childMap = tree.get(p);
    if (!childMap) {
      childMap = new Map<string, number>();
      tree.set(p, childMap);
    }
    childMap.set(c, round2((childMap.get(c) ?? 0) + v));
  }

  const nodes: TreemapNode[] = [];
  for (const [parentName, childMap] of tree.entries()) {
    const children: TreemapNode[] = [];
    let parentSum = 0;
    for (const [childName, val] of childMap.entries()) {
      const rounded = round2(val);
      children.push({ name: childName, value: rounded });
      parentSum = round2(parentSum + rounded);
    }
    children.sort((a, b) => b.value - a.value);
    nodes.push({ name: parentName, value: parentSum, children });
  }
  nodes.sort((a, b) => b.value - a.value);

  return { kind: 'treemap', nodes, unit };
}

function buildSankey3Layer(
  rows: Record<string, CellValue>[],
  layer0Fn: (row: Record<string, CellValue>) => string,
  layer1Fn: (row: Record<string, CellValue>) => string,
  layer2Fn: (row: Record<string, CellValue>) => string,
  metricKey: string,
  unit: string,
): SankeyChartDataset {
  const l0Set = new Set<string>();
  const l1Set = new Set<string>();
  const l2Set = new Set<string>();
  const edge01 = new Map<string, number>();
  const edge12 = new Map<string, number>();

  for (const row of rows) {
    const a = layer0Fn(row);
    const b = layer1Fn(row);
    const c = layer2Fn(row);
    const v = asNumber(row[metricKey]);

    l0Set.add(a);
    l1Set.add(b);
    l2Set.add(c);

    const k01 = `${a}\u0000${b}`;
    const k12 = `${b}\u0000${c}`;
    edge01.set(k01, round2((edge01.get(k01) ?? 0) + v));
    edge12.set(k12, round2((edge12.get(k12) ?? 0) + v));
  }

  const layerColors = ['#2563eb', '#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899'];
  const nodes: SankeyNode[] = [];
  let idx = 0;
  for (const name of l0Set) {
    nodes.push({ name, depth: 0, color: layerColors[idx++ % layerColors.length] });
  }
  for (const name of l1Set) {
    nodes.push({ name, depth: 1, color: layerColors[idx++ % layerColors.length] });
  }
  for (const name of l2Set) {
    nodes.push({ name, depth: 2, color: layerColors[idx++ % layerColors.length] });
  }

  const links: SankeyLink[] = [];
  for (const [key, value] of edge01.entries()) {
    const [source, target] = key.split('\u0000');
    links.push({ source, target, value: round2(value) });
  }
  for (const [key, value] of edge12.entries()) {
    const [source, target] = key.split('\u0000');
    links.push({ source, target, value: round2(value) });
  }

  return { kind: 'sankey', nodes, links, unit };
}

function buildFillEvents(
  table: DataTable,
  preferredColKeys: string[],
  startSeq: number,
  startElapsed: number,
): { events: SwarmEvent[]; nextSeq: number; nextElapsed: number } {
  const events: SwarmEvent[] = [];
  let seq = startSeq;
  let elapsed = startElapsed;
  const totalRows = table.rows.length;
  if (totalRows === 0) {
    return { events, nextSeq: seq, nextElapsed: elapsed };
  }

  const validKeys = preferredColKeys.filter((k) =>
    table.columns.some((c) => c.key === k),
  );
  const colPool =
    validKeys.length > 0 ? validKeys : table.columns.map((c) => c.key);

  const sampleLimit = Math.min(totalRows, 12);
  const targetEvents = sampleLimit <= 8 ? sampleLimit : 8;
  const pairCount = Math.max(0, sampleLimit - targetEvents);
  const singleCount = targetEvents - pairCount;
  const fillColors = ['#2563eb', '#0ea5e9', '#6366f1'];

  let rowCursor = 0;
  for (let i = 0; i < targetEvents && rowCursor < sampleLimit; i++) {
    const batchSize = i < singleCount ? 1 : 2;
    const rowIndices: number[] = [];
    for (let k = 0; k < batchSize && rowCursor < sampleLimit; k++) {
      rowIndices.push(rowCursor++);
    }
    const firstRow = rowIndices[0];
    const lastRow = rowIndices[rowIndices.length - 1];
    const durationMs = 380;
    const colKey = colPool[i % colPool.length];
    const label =
      rowIndices.length === 1
        ? `录入第 ${firstRow + 1} 行数据`
        : `录入第 ${firstRow + 1}~${lastRow + 1} 行数据`;

    events.push({
      id: `evt-${seq++}`,
      type: 'FILL_CELL',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: fillColors[i % fillColors.length],
      cursorCount: 3,
      label,
      rowIndex: firstRow,
      columnKey: colKey,
      rowIndices,
    });
    elapsed += durationMs;
  }

  if (totalRows > sampleLimit) {
    const durationMs = 380;
    events.push({
      id: `evt-${seq++}`,
      type: 'FILL_CELL',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#2563eb',
      cursorCount: 3,
      label: `批量补齐第 ${sampleLimit + 1}~${totalRows} 行明细`,
      rowIndex: Math.min(sampleLimit, totalRows - 1),
      columnKey: colPool[0],
      revealAllRemaining: true,
    });
    elapsed += durationMs;
  }

  return { events, nextSeq: seq, nextElapsed: elapsed };
}

function buildSwarmEvents(
  table: DataTable,
  auditLogs: CleanAuditEntry[],
  metrics: MetricSummary[],
  anomalies: Array<Omit<FlagAnomalyEvent, 'id' | 'type'>>,
  charts: ChartSpec[],
  metricColumnMap: Record<string, string>,
  preferredFillCols: string[],
): SwarmEvent[] {
  const fillPhase = buildFillEvents(table, preferredFillCols, 1, 0);
  const events: SwarmEvent[] = [...fillPhase.events];
  let seq = fillPhase.nextSeq;
  let elapsed = fillPhase.nextElapsed;

  for (const log of auditLogs) {
    const durationMs = 620;
    events.push({
      id: `evt-${seq++}`,
      type: 'CLEAN_CELL',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#10b981',
      cursorCount: 2,
      label: `清洗第 ${log.rowIndex + 1} 行「${log.columnKey}」`,
      rowIndex: log.rowIndex,
      columnKey: log.columnKey,
      rawValue: log.rawValue,
      cleanedValue: log.cleanedValue,
      rule: log.rule,
    });
    elapsed += durationMs;
  }

  for (const metric of metrics) {
    const durationMs = 760;
    events.push({
      id: `evt-${seq++}`,
      type: 'CALC_METRIC',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#2563eb',
      cursorCount: 1,
      metricId: metric.id,
      columnKey: metricColumnMap[metric.id],
      label: `${metric.label} = ${metric.formattedValue}`,
      value: metric.value,
      formula: metric.formula,
    });
    elapsed += durationMs;
  }

  for (const anomaly of anomalies) {
    const durationMs = 760;
    events.push({
      id: `evt-${seq++}`,
      type: 'FLAG_ANOMALY',
      act: 1,
      timestamp: elapsed,
      durationMs,
      cursorColor: '#f97316',
      cursorCount: 1,
      label: `异动预警：第 ${anomaly.rowIndex + 1} 行`,
      ...anomaly,
    });
    elapsed += durationMs;
  }

  const chartPalette = [
    '#2563eb',
    '#8b5cf6',
    '#06b6d4',
    '#10b981',
    '#f59e0b',
    '#ec4899',
    '#6366f1',
    '#14b8a6',
  ];

  const act2Charts = charts.filter((c) => (c.act ?? 2) === 2);
  const act3Charts = charts.filter((c) => c.act === 3);

  act2Charts.forEach((chart, idx) => {
    const durationMs = 920;
    events.push({
      id: `evt-${seq++}`,
      type: 'DRAW_CHART',
      act: 2,
      timestamp: elapsed,
      durationMs,
      cursorColor: chartPalette[idx % chartPalette.length],
      cursorCount: 2,
      label: `绘制 ${chart.title}`,
      chartId: chart.id,
      chartKind: chart.kind,
      title: chart.title,
    });
    elapsed += durationMs;
  });

  act3Charts.forEach((chart, idx) => {
    const durationMs = 920;
    events.push({
      id: `evt-${seq++}`,
      type: 'DRAW_CHART',
      act: 3,
      timestamp: elapsed,
      durationMs,
      cursorColor: chartPalette[(idx + 4) % chartPalette.length],
      cursorCount: 2,
      label: `构建 ${chart.title}`,
      chartId: chart.id,
      chartKind: chart.kind,
      title: chart.title,
    });
    elapsed += durationMs;
  });

  return events;
}

function buildEcommercePreset(): PresetBundle {
  const columns: ColumnMeta[] = [
    { key: 'month', label: '月份', type: 'date', originalIndex: 0 },
    { key: 'region', label: '大区', type: 'string', originalIndex: 1 },
    { key: 'channel', label: '渠道', type: 'string', originalIndex: 2 },
    { key: 'category', label: '类目', type: 'string', originalIndex: 3 },
    { key: 'gmv', label: 'GMV(元)', type: 'currency', originalIndex: 4 },
    { key: 'profit', label: '毛利(元)', type: 'currency', originalIndex: 5 },
    { key: 'orders', label: '订单数', type: 'number', originalIndex: 6 },
    { key: 'roi', label: '投放ROI', type: 'number', originalIndex: 7 },
    { key: 'yoy', label: '环比增幅', type: 'percent', originalIndex: 8 },
  ];

  // 18 rows × 9 columns
  const rows: Record<string, CellValue>[] = [
    { month: '2026-01', region: '华东', channel: '抖音直播', category: '智能穿戴', gmv: 248000, profit: 79360, orders: 620, roi: 4.35, yoy: 0.142 },
    { month: '2026-01', region: '华南', channel: '天猫旗舰', category: '家居小电', gmv: 186400, profit: 63376, orders: 490, roi: 3.72, yoy: 0.086 },
    { month: '2026-01', region: '华北', channel: '京东自营', category: '户外装备', gmv: 152000, profit: 44080, orders: 365, roi: 3.15, yoy: -0.032 },
    { month: '2026-02', region: '华东', channel: '天猫旗舰', category: '家居小电', gmv: 214000, profit: 72760, orders: 540, roi: 3.95, yoy: 0.094 },
    { month: '2026-02', region: '华南', channel: '私域小程序', category: '智能穿戴', gmv: 168000, profit: 63840, orders: 410, roi: 5.12, yoy: 0.175 },
    { month: '2026-02', region: '华北', channel: '抖音直播', category: '户外装备', gmv: 176500, profit: 52950, orders: 445, roi: 3.68, yoy: 0.068 },
    { month: '2026-03', region: '华东', channel: '抖音直播', category: '智能穿戴', gmv: 295000, profit: 97350, orders: 740, roi: 4.68, yoy: 0.185 },
    { month: '2026-03', region: '华南', channel: '京东自营', category: '家居小电', gmv: 198000, profit: 59400, orders: 515, roi: 3.42, yoy: 0.054 },
    { month: '2026-03', region: '华北', channel: '私域小程序', category: '智能穿戴', gmv: 142000, profit: 55380, orders: 330, roi: 5.34, yoy: 0.128 },
    { month: '2026-04', region: '华东', channel: '抖音直播', category: '家居小电', gmv: 342000, profit: 116280, orders: 860, roi: 4.92, yoy: 0.286 },
    { month: '2026-04', region: '华南', channel: '天猫旗舰', category: '户外装备', gmv: 226000, profit: 72320, orders: 560, roi: 3.84, yoy: 0.112 },
    { month: '2026-04', region: '华北', channel: '京东自营', category: '智能穿戴', gmv: 184000, profit: 53360, orders: 430, roi: 3.28, yoy: 0.041 },
    { month: '2026-05', region: '华东', channel: '天猫旗舰', category: '智能穿戴', gmv: 318000, profit: 108120, orders: 790, roi: 4.46, yoy: 0.164 },
    { month: '2026-05', region: '华南', channel: '抖音直播', category: '户外装备', gmv: 264000, profit: 81840, orders: 680, roi: 4.18, yoy: 0.138 },
    { month: '2026-05', region: '华北', channel: '私域小程序', category: '家居小电', gmv: 162000, profit: 63180, orders: 385, roi: 5.48, yoy: 0.192 },
    { month: '2026-06', region: '华南', channel: '京东自营', category: '户外装备', gmv: 138000, profit: 34500, orders: 340, roi: 1.65, yoy: -0.124 },
    { month: '2026-06', region: '华东', channel: '私域小程序', category: '智能穿戴', gmv: 286000, profit: 111540, orders: 695, roi: 5.62, yoy: 0.224 },
    { month: '2026-06', region: '华北', channel: '天猫旗舰', category: '家居小电', gmv: 244000, profit: 80520, orders: 605, roi: 4.05, yoy: 0.106 },
  ];

  const auditLogs: CleanAuditEntry[] = [
    {
      rowIndex: 1,
      columnKey: 'gmv',
      rawValue: '¥ 186,400.00',
      cleanedValue: 186400,
      rule: 'currency_strip',
      note: '去除币种符号与千分位逗号',
    },
    {
      rowIndex: 3,
      columnKey: 'month',
      rawValue: '2026/2/01',
      cleanedValue: '2026-02',
      rule: 'date_normalize',
      note: '统一斜杠日期为 YYYY-MM 规范格式',
    },
    {
      rowIndex: 6,
      columnKey: 'yoy',
      rawValue: ' 18.5% ',
      cleanedValue: 0.185,
      rule: 'percent_normalize',
      note: '百分号文本转为确定性小数比率',
    },
    {
      rowIndex: 9,
      columnKey: 'channel',
      rawValue: '  抖音直播  ',
      cleanedValue: '抖音直播',
      rule: 'trim_whitespace',
      note: '清理渠道维度首尾不可见空格',
    },
    {
      rowIndex: 10,
      columnKey: 'profit',
      rawValue: '￥72,320',
      cleanedValue: 72320,
      rule: 'currency_strip',
      note: '全角人民币符号清洗为数值',
    },
    {
      rowIndex: 15,
      columnKey: 'yoy',
      rawValue: '-12.4%',
      cleanedValue: -0.124,
      rule: 'percent_normalize',
      note: '负向百分比文本标准化',
    },
  ];

  const table: DataTable = {
    sourceName: '全渠道电商经营明细_2026H1.csv',
    columns,
    rows,
    auditLogs,
  };

  const profiles = buildProfiles(columns, rows);

  // Deterministic KPIs from rows
  const totalGmv = round2(rows.reduce((s, r) => s + asNumber(r.gmv), 0));
  const totalProfit = round2(rows.reduce((s, r) => s + asNumber(r.profit), 0));
  const avgRoi = round2(
    rows.reduce((s, r) => s + asNumber(r.roi), 0) / rows.length,
  );
  const marginRatio = totalGmv > 0 ? totalProfit / totalGmv : 0;

  const metrics: MetricSummary[] = [
    {
      id: 'metric-total-gmv',
      label: '总 GMV',
      value: totalGmv,
      formattedValue: formatCurrency(totalGmv),
      formula: '=SUM(E2:E19)',
      deltaPercent: 14.8,
    },
    {
      id: 'metric-total-profit',
      label: '累计毛利',
      value: totalProfit,
      formattedValue: formatCurrency(totalProfit),
      formula: '=SUM(F2:F19)',
      deltaPercent: 16.2,
    },
    {
      id: 'metric-avg-roi',
      label: '平均投放 ROI',
      value: avgRoi,
      formattedValue: `${avgRoi.toFixed(2)}x`,
      formula: '=AVERAGE(H2:H19)',
      deltaPercent: 6.4,
    },
    {
      id: 'metric-margin-rate',
      label: '综合毛利率',
      value: round2(marginRatio * 100),
      formattedValue: formatPercent(marginRatio),
      formula: '=SUM(F2:F19)/SUM(E2:E19)',
      deltaPercent: 1.3,
    },
  ];

  const months = uniqueOrdered(rows.map((r) => asString(r.month)));
  const regions = uniqueOrdered(rows.map((r) => asString(r.region)));
  const channels = uniqueOrdered(rows.map((r) => asString(r.channel)));

  // Act 2 Chart 1: KPI trend line (Monthly GMV & Profit)
  const monthlyGmv = months.map((m) =>
    round2(
      rows
        .filter((r) => r.month === m)
        .reduce((sum, r) => sum + asNumber(r.gmv), 0),
    ),
  );
  const monthlyProfit = months.map((m) =>
    round2(
      rows
        .filter((r) => r.month === m)
        .reduce((sum, r) => sum + asNumber(r.profit), 0),
    ),
  );
  const act2Line: LineChartDataset = {
    kind: 'line',
    categories: months,
    unit: '元',
    series: [
      { name: '月度 GMV', values: monthlyGmv, color: '#2563eb', area: true, smooth: true },
      { name: '月度毛利', values: monthlyProfit, color: '#10b981', area: true, smooth: true },
    ],
  };

  // Act 2 Chart 2: Efficiency bubble scatter (orders vs roi, bubble size = gmv)
  const act2Scatter: ScatterChartDataset = {
    kind: 'scatter',
    xLabel: '订单数',
    yLabel: '投放 ROI',
    sizeLabel: 'GMV',
    xUnit: '单',
    yUnit: 'x',
    points: rows.map((r) => ({
      name: `${asString(r.month)} ${asString(r.region)}·${asString(r.channel)}`,
      group: asString(r.region),
      x: asNumber(r.orders),
      y: asNumber(r.roi),
      size: asNumber(r.gmv),
    })),
  };

  // Act 2 Chart 3: Stacked trend by region per month
  const regionColors = ['#2563eb', '#0ea5e9', '#10b981'];
  const act2Stacked: BarChartDataset = {
    kind: 'bar',
    categories: months,
    unit: '元',
    stacked: true,
    series: regions.map((region, idx) => ({
      name: region,
      stack: 'gmv',
      color: regionColors[idx % regionColors.length],
      values: months.map((m) =>
        round2(
          rows
            .filter((r) => r.month === m && r.region === region)
            .reduce((sum, r) => sum + asNumber(r.gmv), 0),
        ),
      ),
    })),
  };

  // Act 2 Chart 4: Nested Treemap (region -> category)
  const act2Treemap = buildTreemap2Level(rows, 'region', 'category', 'gmv', '元');

  // Act 3 Chart 5: Heatmap matrix (channel x region GMV)
  const heatCells: Array<[number, number, number]> = [];
  let heatMin = Infinity;
  let heatMax = -Infinity;
  channels.forEach((channel, xi) => {
    regions.forEach((region, yi) => {
      const val = round2(
        rows
          .filter((r) => r.channel === channel && r.region === region)
          .reduce((sum, r) => sum + asNumber(r.gmv), 0),
      );
      heatCells.push([xi, yi, val]);
      if (val < heatMin) heatMin = val;
      if (val > heatMax) heatMax = val;
    });
  });
  const act3Heatmap: HeatmapChartDataset = {
    kind: 'heatmap',
    xLabels: channels,
    yLabels: regions,
    cells: heatCells,
    min: Number.isFinite(heatMin) ? heatMin : 0,
    max: Number.isFinite(heatMax) ? heatMax : 0,
    unit: '元',
  };

  // Act 3 Chart 6: Center index radial donut (channel share, center = margin rate)
  const donutColors = ['#2563eb', '#06b6d4', '#10b981', '#8b5cf6'];
  const act3Donut: PieChartDataset = {
    kind: 'pie',
    unit: '元',
    donut: true,
    centerLabel: '综合毛利率',
    centerValue: formatPercent(marginRatio),
    slices: channels.map((channel, idx) => ({
      name: channel,
      color: donutColors[idx % donutColors.length],
      value: round2(
        rows
          .filter((r) => r.channel === channel)
          .reduce((sum, r) => sum + asNumber(r.gmv), 0),
      ),
    })),
  };

  // Act 3 Chart 7: Full-chain Sankey (channel -> category -> region)
  const act3Sankey = buildSankey3Layer(
    rows,
    (r) => asString(r.channel),
    (r) => asString(r.category),
    (r) => asString(r.region),
    'gmv',
    '元',
  );

  // Act 3 Chart 8: Top ranking gradient horizontal bar (region · channel by GMV)
  const comboMap = new Map<string, number>();
  for (const r of rows) {
    const label = `${asString(r.region)}·${asString(r.channel)}`;
    comboMap.set(label, round2((comboMap.get(label) ?? 0) + asNumber(r.gmv)));
  }
  const topCombos = Array.from(comboMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const act3TopBar: BarChartDataset = {
    kind: 'bar',
    horizontal: true,
    unit: '元',
    categories: topCombos.map(([name]) => name),
    series: [
      {
        name: '累计 GMV',
        values: topCombos.map(([, v]) => v),
        color: '#2563eb',
      },
    ],
  };

  const charts: ChartSpec[] = [
    {
      id: 'eco-act2-line',
      act: 2,
      kind: 'line',
      title: '月度 GMV 与毛利双曲线',
      subtitle: '6 个月确定性汇总走势',
      dimensionKey: 'month',
      metricKeys: ['gmv', 'profit'],
      dataset: act2Line,
    },
    {
      id: 'eco-act2-scatter',
      act: 2,
      kind: 'scatter',
      title: '订单量 × 投放 ROI 效率气泡',
      subtitle: '气泡面积映射单笔记录 GMV',
      dimensionKey: 'region',
      metricKeys: ['orders', 'roi', 'gmv'],
      dataset: act2Scatter,
    },
    {
      id: 'eco-act2-stacked',
      act: 2,
      kind: 'bar',
      title: '大区贡献堆叠趋势',
      subtitle: '华东 / 华南 / 华北月度结构',
      dimensionKey: 'month',
      secondaryDimensionKey: 'region',
      metricKeys: ['gmv'],
      dataset: act2Stacked,
    },
    {
      id: 'eco-act2-treemap',
      act: 2,
      kind: 'treemap',
      title: '大区 → 类目 GMV 嵌套树图',
      subtitle: '面积精准对应明细汇总占比',
      dimensionKey: 'region',
      secondaryDimensionKey: 'category',
      metricKeys: ['gmv'],
      dataset: act2Treemap,
    },
    {
      id: 'eco-act3-heatmap',
      act: 3,
      kind: 'heatmap',
      title: '渠道 × 大区热力矩阵',
      subtitle: '定位高产核心阵地与洼地',
      dimensionKey: 'channel',
      secondaryDimensionKey: 'region',
      metricKeys: ['gmv'],
      dataset: act3Heatmap,
    },
    {
      id: 'eco-act3-donut',
      act: 3,
      kind: 'pie',
      title: '全渠道 GMV 占比与毛利指数',
      subtitle: '中心大字实时锁定综合毛利率',
      dimensionKey: 'channel',
      metricKeys: ['gmv'],
      dataset: act3Donut,
    },
    {
      id: 'eco-act3-sankey',
      act: 3,
      kind: 'sankey',
      title: '渠道 → 类目 → 大区全链路桑基图',
      subtitle: '全链路流向边权 100% 守恒',
      dimensionKey: 'channel',
      secondaryDimensionKey: 'category',
      metricKeys: ['gmv'],
      dataset: act3Sankey,
    },
    {
      id: 'eco-act3-topbar',
      act: 3,
      kind: 'bar',
      title: 'Top 6 区域渠道业绩排行',
      subtitle: '按累计 GMV 降序排列',
      dimensionKey: 'channel',
      metricKeys: ['gmv'],
      dataset: act3TopBar,
    },
  ];

  const anomalies: Array<Omit<FlagAnomalyEvent, 'id' | 'type'>> = [
    {
      rowIndex: 9,
      columnKey: 'gmv',
      value: rows[9].gmv,
      reason:
        '4 月华东·抖音直播单月 GMV 突破 ¥34.2 万（环比 +28.6%），头部达人专场拉动显著。',
    },
    {
      rowIndex: 15,
      columnKey: 'roi',
      value: rows[15].roi,
      reason:
        '6 月华南·京东自营投放 ROI 跌至 1.65x（环比 -12.4%），建议排查大促后流量衰退。',
    },
  ];

  const events = buildSwarmEvents(
    table,
    auditLogs,
    metrics,
    anomalies,
    charts,
    {
      'metric-total-gmv': 'gmv',
      'metric-total-profit': 'profit',
      'metric-avg-roi': 'roi',
      'metric-margin-rate': 'profit',
    },
    ['gmv', 'channel', 'profit', 'orders'],
  );

  const dashboard: DashboardSpec = {
    title: '全渠道电商经营智能看板',
    sourceName: table.sourceName,
    rowCount: rows.length,
    columnCount: columns.length,
    profiles,
    metrics,
    charts,
    events,
    degradedTwoColumnMode: false,
    resolvedMapping: {
      primaryMetricKey: 'gmv',
      secondaryMetricKey: 'profit',
      primaryDimensionKey: 'region',
      secondaryDimensionKey: 'channel',
    },
  };

  return {
    id: 'ecommerce',
    name: '全渠道电商经营明细',
    description: '18 行 × 9 列 · 含脏货币/日期清洗、投放异动预警与全链路桑基流向',
    table,
    dashboard,
  };
}

function buildPersonalLedgerPreset(): PresetBundle {
  const columns: ColumnMeta[] = [
    { key: 'date', label: '账单日期', type: 'date', originalIndex: 0 },
    { key: 'account', label: '支付账户', type: 'string', originalIndex: 1 },
    { key: 'category', label: '消费类目', type: 'string', originalIndex: 2 },
    { key: 'merchant', label: '商户摘要', type: 'string', originalIndex: 3 },
    { key: 'amount', label: '支出金额(元)', type: 'currency', originalIndex: 4 },
    { key: 'deviation', label: '较均偏离', type: 'percent', originalIndex: 5 },
  ];

  // 18 rows × 6 columns
  const rows: Record<string, CellValue>[] = [
    { date: '2026-01-05', account: '招行信用卡', category: '居住物业', merchant: '公寓月租', amount: 3650, deviation: 0.02 },
    { date: '2026-01-14', account: '微信零钱', category: '餐饮美食', merchant: '盒马鲜生', amount: 468.5, deviation: -0.06 },
    { date: '2026-01-23', account: '支付宝花呗', category: '交通出行', merchant: '高铁12306', amount: 642, deviation: 0.14 },
    { date: '2026-02-05', account: '招行信用卡', category: '居住物业', merchant: '公寓月租', amount: 3650, deviation: 0.02 },
    { date: '2026-02-16', account: '微信零钱', category: '餐饮美食', merchant: '海底捞聚餐', amount: 780, deviation: 0.28 },
    { date: '2026-02-22', account: '支付宝花呗', category: '数码订阅', merchant: '云盘与AI订阅', amount: 328, deviation: -0.12 },
    { date: '2026-03-05', account: '招行信用卡', category: '居住物业', merchant: '公寓月租', amount: 3650, deviation: 0.02 },
    { date: '2026-03-11', account: '微信零钱', category: '生活日用', merchant: '山姆会员店', amount: 912.5, deviation: 0.19 },
    { date: '2026-03-27', account: '支付宝花呗', category: '交通出行', merchant: '滴滴与地铁', amount: 386, deviation: -0.15 },
    { date: '2026-04-05', account: '招行信用卡', category: '居住物业', merchant: '公寓月租', amount: 3650, deviation: 0.02 },
    { date: '2026-04-18', account: '支付宝花呗', category: '数码订阅', merchant: '显示器外设升级', amount: 2499, deviation: 0.86 },
    { date: '2026-04-26', account: '微信零钱', category: '餐饮美食', merchant: '美团外卖汇总', amount: 615, deviation: 0.05 },
    { date: '2026-05-05', account: '招行信用卡', category: '居住物业', merchant: '公寓月租', amount: 3650, deviation: 0.02 },
    { date: '2026-05-15', account: '微信零钱', category: '休闲娱乐', merchant: '周末露营民宿', amount: 1280.5, deviation: 0.44 },
    { date: '2026-05-24', account: '支付宝花呗', category: '生活日用', merchant: '京东超市补货', amount: 540, deviation: -0.08 },
    { date: '2026-06-05', account: '招行信用卡', category: '居住物业', merchant: '公寓月租', amount: 3650, deviation: 0.02 },
    { date: '2026-06-12', account: '招行信用卡', category: '休闲娱乐', merchant: '年中短途机酒', amount: 2860, deviation: 0.72 },
    { date: '2026-06-21', account: '微信零钱', category: '餐饮美食', merchant: '日常咖啡与轻食', amount: 495, deviation: -0.11 },
  ];

  const auditLogs: CleanAuditEntry[] = [
    {
      rowIndex: 0,
      columnKey: 'amount',
      rawValue: '¥3,650.00',
      cleanedValue: 3650,
      rule: 'currency_strip',
      note: '去除账单金额人民币符号与逗号',
    },
    {
      rowIndex: 4,
      columnKey: 'account',
      rawValue: '  微信零钱 ',
      cleanedValue: '微信零钱',
      rule: 'trim_whitespace',
      note: '移除导出的账户名冗余空格',
    },
    {
      rowIndex: 7,
      columnKey: 'date',
      rawValue: '2026/3/11',
      cleanedValue: '2026-03-11',
      rule: 'date_normalize',
      note: '标准化日期为 ISO YYYY-MM-DD',
    },
    {
      rowIndex: 10,
      columnKey: 'deviation',
      rawValue: '+86.0%',
      cleanedValue: 0.86,
      rule: 'percent_normalize',
      note: '带加号百分比文本标准化',
    },
    {
      rowIndex: 13,
      columnKey: 'amount',
      rawValue: 'RMB 1,280.50',
      cleanedValue: 1280.5,
      rule: 'currency_strip',
      note: '去除 RMB 前缀并保留两位小数',
    },
  ];

  const table: DataTable = {
    sourceName: '个人半年度脱敏收支账单_2026H1.csv',
    columns,
    rows,
    auditLogs,
  };

  const profiles = buildProfiles(columns, rows);

  const totalExpense = round2(rows.reduce((s, r) => s + asNumber(r.amount), 0));
  const avgExpense = round2(totalExpense / rows.length);
  const maxExpense = round2(Math.max(...rows.map((r) => asNumber(r.amount))));
  const discretionaryCategories = new Set(['餐饮美食', '数码订阅', '休闲娱乐']);
  const discretionarySum = round2(
    rows
      .filter((r) => discretionaryCategories.has(asString(r.category)))
      .reduce((s, r) => s + asNumber(r.amount), 0),
  );
  const discretionaryRatio = totalExpense > 0 ? discretionarySum / totalExpense : 0;

  const metrics: MetricSummary[] = [
    {
      id: 'ledger-total-expense',
      label: '半年度总支出',
      value: totalExpense,
      formattedValue: formatCurrency2(totalExpense),
      formula: '=SUM(E2:E19)',
      deltaPercent: 8.4,
    },
    {
      id: 'ledger-avg-ticket',
      label: '单笔平均支出',
      value: avgExpense,
      formattedValue: formatCurrency2(avgExpense),
      formula: '=AVERAGE(E2:E19)',
      deltaPercent: 3.1,
    },
    {
      id: 'ledger-max-expense',
      label: '单笔最高支出',
      value: maxExpense,
      formattedValue: formatCurrency(maxExpense),
      formula: '=MAX(E2:E19)',
      deltaPercent: 0,
    },
    {
      id: 'ledger-discretionary-rate',
      label: '弹性消费占比',
      value: round2(discretionaryRatio * 100),
      formattedValue: formatPercent(discretionaryRatio),
      formula:
        '=SUM(SUMIF(C2:C19,{"餐饮美食","数码订阅","休闲娱乐"},E2:E19))/SUM(E2:E19)',
      deltaPercent: 5.2,
    },
  ];

  const months = uniqueOrdered(rows.map((r) => asString(r.date).slice(0, 7)));
  const accounts = uniqueOrdered(rows.map((r) => asString(r.account)));
  const categories = uniqueOrdered(rows.map((r) => asString(r.category)));

  // Act 2 Chart 1: Monthly expense & avg per tx
  const monthlyExpense = months.map((m) =>
    round2(
      rows
        .filter((r) => asString(r.date).startsWith(m))
        .reduce((s, r) => s + asNumber(r.amount), 0),
    ),
  );
  const monthlyAvg = months.map((m) => {
    const subset = rows.filter((r) => asString(r.date).startsWith(m));
    const sum = subset.reduce((s, r) => s + asNumber(r.amount), 0);
    return subset.length > 0 ? round2(sum / subset.length) : 0;
  });
  const act2Line: LineChartDataset = {
    kind: 'line',
    categories: months,
    unit: '元',
    series: [
      { name: '月度总支出', values: monthlyExpense, color: '#2563eb', area: true, smooth: true },
      { name: '单笔均额', values: monthlyAvg, color: '#f59e0b', area: false, smooth: true },
    ],
  };

  // Act 2 Chart 2: Category efficiency scatter (tx count vs avg ticket, size = total amount)
  const act2Scatter: ScatterChartDataset = {
    kind: 'scatter',
    xLabel: '消费笔数',
    yLabel: '单笔均额',
    sizeLabel: '类目总支出',
    xUnit: '笔',
    yUnit: '元',
    points: categories.map((cat) => {
      const subset = rows.filter((r) => r.category === cat);
      const sum = round2(subset.reduce((s, r) => s + asNumber(r.amount), 0));
      const avg = subset.length > 0 ? round2(sum / subset.length) : 0;
      return {
        name: cat,
        group: discretionaryCategories.has(cat) ? '弹性消费' : '刚性支出',
        x: subset.length,
        y: avg,
        size: sum,
      };
    }),
  };

  // Act 2 Chart 3: Stacked monthly trend by account
  const accColors = ['#2563eb', '#10b981', '#0ea5e9'];
  const act2Stacked: BarChartDataset = {
    kind: 'bar',
    categories: months,
    unit: '元',
    stacked: true,
    series: accounts.map((acc, idx) => ({
      name: acc,
      stack: 'expense',
      color: accColors[idx % accColors.length],
      values: months.map((m) =>
        round2(
          rows
            .filter((r) => asString(r.date).startsWith(m) && r.account === acc)
            .reduce((s, r) => s + asNumber(r.amount), 0),
        ),
      ),
    })),
  };

  // Act 2 Chart 4: Nested Treemap (account -> category)
  const act2Treemap = buildTreemap2Level(rows, 'account', 'category', 'amount', '元');

  // Act 3 Chart 5: Heatmap (month x account)
  const heatCells: Array<[number, number, number]> = [];
  let heatMin = Infinity;
  let heatMax = -Infinity;
  months.forEach((m, xi) => {
    accounts.forEach((acc, yi) => {
      const val = round2(
        rows
          .filter((r) => asString(r.date).startsWith(m) && r.account === acc)
          .reduce((s, r) => s + asNumber(r.amount), 0),
      );
      heatCells.push([xi, yi, val]);
      if (val < heatMin) heatMin = val;
      if (val > heatMax) heatMax = val;
    });
  });
  const act3Heatmap: HeatmapChartDataset = {
    kind: 'heatmap',
    xLabels: months,
    yLabels: accounts,
    cells: heatCells,
    min: Number.isFinite(heatMin) ? heatMin : 0,
    max: Number.isFinite(heatMax) ? heatMax : 0,
    unit: '元',
  };

  // Act 3 Chart 6: Donut (category share + center discretionary rate)
  const catColors = ['#2563eb', '#10b981', '#06b6d4', '#8b5cf6', '#f59e0b', '#ec4899'];
  const act3Donut: PieChartDataset = {
    kind: 'pie',
    unit: '元',
    donut: true,
    centerLabel: '弹性消费占比',
    centerValue: formatPercent(discretionaryRatio),
    slices: categories.map((cat, idx) => ({
      name: cat,
      color: catColors[idx % catColors.length],
      value: round2(
        rows
          .filter((r) => r.category === cat)
          .reduce((s, r) => s + asNumber(r.amount), 0),
      ),
    })),
  };

  // Act 3 Chart 7: Full-chain Sankey (account -> category -> quarter)
  const act3Sankey = buildSankey3Layer(
    rows,
    (r) => asString(r.account),
    (r) => asString(r.category),
    (r) => (asString(r.date).slice(5, 7) <= '03' ? 'Q1 支出' : 'Q2 支出'),
    'amount',
    '元',
  );

  // Act 3 Chart 8: Top 6 merchants/items by amount
  const merchantMap = new Map<string, number>();
  for (const r of rows) {
    const label = asString(r.merchant);
    merchantMap.set(label, round2((merchantMap.get(label) ?? 0) + asNumber(r.amount)));
  }
  const topMerchants = Array.from(merchantMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const act3TopBar: BarChartDataset = {
    kind: 'bar',
    horizontal: true,
    unit: '元',
    categories: topMerchants.map(([name]) => name),
    series: [
      {
        name: '累计支出',
        values: topMerchants.map(([, v]) => v),
        color: '#0ea5e9',
      },
    ],
  };

  const charts: ChartSpec[] = [
    {
      id: 'ledger-act2-line',
      act: 2,
      kind: 'line',
      title: '月度支出与单笔均额走势',
      subtitle: '识别大额弹性消费波峰',
      dimensionKey: 'date',
      metricKeys: ['amount'],
      dataset: act2Line,
    },
    {
      id: 'ledger-act2-scatter',
      act: 2,
      kind: 'scatter',
      title: '消费频次 × 笔均金额气泡图',
      subtitle: '区分高频小额与低频大额类目',
      dimensionKey: 'category',
      metricKeys: ['amount'],
      dataset: act2Scatter,
    },
    {
      id: 'ledger-act2-stacked',
      act: 2,
      kind: 'bar',
      title: '账户资金月度堆叠趋势',
      subtitle: '微信 / 支付宝 / 信用卡月度占比',
      dimensionKey: 'date',
      secondaryDimensionKey: 'account',
      metricKeys: ['amount'],
      dataset: act2Stacked,
    },
    {
      id: 'ledger-act2-treemap',
      act: 2,
      kind: 'treemap',
      title: '账户 → 类目支出嵌套树图',
      subtitle: '精准还原每张卡的资金去向',
      dimensionKey: 'account',
      secondaryDimensionKey: 'category',
      metricKeys: ['amount'],
      dataset: act2Treemap,
    },
    {
      id: 'ledger-act3-heatmap',
      act: 3,
      kind: 'heatmap',
      title: '月份 × 支付账户热力矩阵',
      subtitle: '月度资金流出集中度分布',
      dimensionKey: 'date',
      secondaryDimensionKey: 'account',
      metricKeys: ['amount'],
      dataset: act3Heatmap,
    },
    {
      id: 'ledger-act3-donut',
      act: 3,
      kind: 'pie',
      title: '消费类目占比与弹性消费指数',
      subtitle: '中心大字标注非刚性支出占比',
      dimensionKey: 'category',
      metricKeys: ['amount'],
      dataset: act3Donut,
    },
    {
      id: 'ledger-act3-sankey',
      act: 3,
      kind: 'sankey',
      title: '账户 → 类目 → 季度资金桑基流向',
      subtitle: '资金流向边权 100% 守恒',
      dimensionKey: 'account',
      secondaryDimensionKey: 'category',
      metricKeys: ['amount'],
      dataset: act3Sankey,
    },
    {
      id: 'ledger-act3-topbar',
      act: 3,
      kind: 'bar',
      title: 'Top 6 商户累计支出排行',
      subtitle: '定位核心固定与大额消费项',
      dimensionKey: 'merchant',
      metricKeys: ['amount'],
      dataset: act3TopBar,
    },
  ];

  const anomalies: Array<Omit<FlagAnomalyEvent, 'id' | 'type'>> = [
    {
      rowIndex: 10,
      columnKey: 'amount',
      value: rows[10].amount,
      reason:
        '4 月「显示器外设升级」单笔支出 ¥2,499，较数码类均值偏离 +86.0%，属于非周期大额支出。',
    },
    {
      rowIndex: 16,
      columnKey: 'amount',
      value: rows[16].amount,
      reason:
        '6 月「年中短途机酒」单笔支出 ¥2,860，较休闲均值偏离 +72.0%，推高 Q2 信用卡账单。',
    },
  ];

  const events = buildSwarmEvents(
    table,
    auditLogs,
    metrics,
    anomalies,
    charts,
    {
      'ledger-total-expense': 'amount',
      'ledger-avg-ticket': 'amount',
      'ledger-max-expense': 'amount',
      'ledger-discretionary-rate': 'amount',
    },
    ['amount', 'category', 'merchant', 'account'],
  );

  const dashboard: DashboardSpec = {
    title: '个人月度收支智能分析看板',
    sourceName: table.sourceName,
    rowCount: rows.length,
    columnCount: columns.length,
    profiles,
    metrics,
    charts,
    events,
    degradedTwoColumnMode: false,
    resolvedMapping: {
      primaryMetricKey: 'amount',
      secondaryMetricKey: null,
      primaryDimensionKey: 'account',
      secondaryDimensionKey: 'category',
    },
  };

  return {
    id: 'personal-ledger',
    name: '个人月度收支账单',
    description: '18 行 × 6 列 · 含多币种清洗、大额弹性消费预警与季度资金流向',
    table,
    dashboard,
  };
}

const PRESET_BUILDERS: Record<PresetId, () => PresetBundle> = {
  ecommerce: buildEcommercePreset,
  'personal-ledger': buildPersonalLedgerPreset,
};

export const PRESET_IDS: readonly PresetId[] = ['ecommerce', 'personal-ledger'];

export function getPresetBundle(id: PresetId = 'ecommerce'): PresetBundle {
  return PRESET_BUILDERS[id]();
}

export function listPresetBundles(): PresetBundle[] {
  return PRESET_IDS.map((id) => getPresetBundle(id));
}
