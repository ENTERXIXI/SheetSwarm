/**
 * SheetSwarm Core Contracts (Pure TypeScript, zero DOM/Window/Canvas dependencies).
 * Must remain 100% runnable in Node / Vitest / Web Worker environments.
 */

export type CellValue = string | number | boolean | null;

export type ColumnType =
  | 'string'
  | 'number'
  | 'currency'
  | 'percent'
  | 'date'
  | 'boolean'
  | 'unknown';

export interface ColumnMeta {
  key: string;
  label: string;
  type: ColumnType;
  originalIndex: number;
  nullable?: boolean;
}

export type CleanAuditRule =
  | 'currency_strip'
  | 'date_normalize'
  | 'header_skip'
  | 'trim_whitespace'
  | 'percent_normalize'
  | 'empty_fill'
  | 'custom';

export interface CleanAuditEntry {
  rowIndex: number;
  columnKey: string;
  rawValue: unknown;
  cleanedValue: CellValue;
  rule: CleanAuditRule;
  note?: string;
}

export interface DataTable {
  sourceName: string;
  columns: ColumnMeta[];
  rows: Record<string, CellValue>[];
  auditLogs: CleanAuditEntry[];
}

export interface ColumnProfile {
  key: string;
  label: string;
  inferredType: ColumnType;
  nonNullCount: number;
  nullCount: number;
  uniqueCount: number;
  min?: number | string;
  max?: number | string;
  sum?: number;
  mean?: number;
  isDimension: boolean;
  isMetric: boolean;
}

export type DashboardAct = 1 | 2 | 3;

export type ChartKind =
  | 'bar'
  | 'line'
  | 'scatter'
  | 'pie'
  | 'heatmap'
  | 'treemap'
  | 'sankey';

export interface LineSeriesData {
  name: string;
  values: number[];
  color?: string;
  area?: boolean;
  stack?: string;
  yAxisIndex?: 0 | 1;
  smooth?: boolean;
}

export interface LineChartDataset {
  kind: 'line';
  categories: string[];
  series: LineSeriesData[];
  unit?: string;
  secondaryUnit?: string;
  stacked?: boolean;
}

export interface BarSeriesData {
  name: string;
  values: number[];
  color?: string;
  stack?: string;
}

export interface BarChartDataset {
  kind: 'bar';
  categories: string[];
  series: BarSeriesData[];
  unit?: string;
  horizontal?: boolean;
  stacked?: boolean;
}

export interface ScatterPoint {
  name: string;
  group: string;
  x: number;
  y: number;
  size: number;
}

export interface ScatterChartDataset {
  kind: 'scatter';
  xLabel: string;
  yLabel: string;
  sizeLabel: string;
  xUnit?: string;
  yUnit?: string;
  points: ScatterPoint[];
}

export interface PieSlice {
  name: string;
  value: number;
  color?: string;
  isPlaceholder?: boolean;
}

export interface PieChartDataset {
  kind: 'pie';
  slices: PieSlice[];
  unit?: string;
  centerLabel?: string;
  centerValue?: string;
  donut?: boolean;
}

export interface HeatmapChartDataset {
  kind: 'heatmap';
  xLabels: string[];
  yLabels: string[];
  cells: Array<[number, number, number]>;
  min: number;
  max: number;
  unit?: string;
}

export interface TreemapNode {
  name: string;
  value: number;
  children?: TreemapNode[];
  isPlaceholder?: boolean;
}

export interface TreemapChartDataset {
  kind: 'treemap';
  nodes: TreemapNode[];
  unit?: string;
}

export interface SankeyNode {
  name: string;
  depth?: number;
  color?: string;
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export interface SankeyChartDataset {
  kind: 'sankey';
  nodes: SankeyNode[];
  links: SankeyLink[];
  unit?: string;
}

export type ChartDataset =
  | BarChartDataset
  | LineChartDataset
  | ScatterChartDataset
  | PieChartDataset
  | HeatmapChartDataset
  | TreemapChartDataset
  | SankeyChartDataset;

export type SwarmEventType =
  | 'FILL_CELL'
  | 'CLEAN_CELL'
  | 'CALC_METRIC'
  | 'DRAW_CHART'
  | 'FLAG_ANOMALY';

interface BaseSwarmEvent {
  id: string;
  type: SwarmEventType;
  timestamp?: number;
  cursorColor?: string;
  act?: DashboardAct;
  label?: string;
  cursorCount?: number;
  durationMs?: number;
}

export interface FillCellEvent extends BaseSwarmEvent {
  type: 'FILL_CELL';
  rowIndex: number;
  columnKey?: string;
  rowIndices?: number[];
  revealAllRemaining?: boolean;
}

export interface CleanCellEvent extends BaseSwarmEvent {
  type: 'CLEAN_CELL';
  rowIndex: number;
  columnKey: string;
  rawValue: unknown;
  cleanedValue: CellValue;
  rule: CleanAuditRule;
}

export interface CalcMetricEvent extends BaseSwarmEvent {
  type: 'CALC_METRIC';
  metricId: string;
  label: string;
  value: number;
  formula?: string;
  columnKey?: string;
}

export interface DrawChartEvent extends BaseSwarmEvent {
  type: 'DRAW_CHART';
  chartId: string;
  chartKind: ChartKind;
  title: string;
}

export interface FlagAnomalyEvent extends BaseSwarmEvent {
  type: 'FLAG_ANOMALY';
  rowIndex: number;
  columnKey: string;
  value: CellValue;
  reason: string;
}

export type SwarmEvent =
  | FillCellEvent
  | CleanCellEvent
  | CalcMetricEvent
  | DrawChartEvent
  | FlagAnomalyEvent;

export interface MetricSummary {
  id: string;
  label: string;
  value: number;
  formattedValue: string;
  formula?: string;
  deltaPercent?: number;
}

export interface ChartSpec {
  id: string;
  kind: ChartKind;
  title: string;
  subtitle?: string;
  dimensionKey: string;
  metricKeys: string[];
  secondaryDimensionKey?: string;
  act?: DashboardAct;
  dataset?: ChartDataset;
}

export interface DashboardSpec {
  title: string;
  sourceName: string;
  rowCount: number;
  columnCount: number;
  profiles: ColumnProfile[];
  metrics: MetricSummary[];
  charts: ChartSpec[];
  events: SwarmEvent[];
  degradedTwoColumnMode?: boolean;
  resolvedMapping?: ProfileOverrides;
}

export type PresetId = 'ecommerce' | 'personal-ledger';

export interface PresetBundle {
  id: PresetId;
  name: string;
  description: string;
  table: DataTable;
  dashboard: DashboardSpec;
}

export interface IngestWarning {
  code: string;
  message: string;
}

export interface IngestResult {
  table: DataTable;
  dashboard: DashboardSpec;
  warnings: IngestWarning[];
  detectedEncoding?: 'utf-8' | 'gb18030';
  skippedHeaderRows: number;
}

export type ComputeWorkerRequest =
  | {
      requestId: number;
      type: 'csv-bytes';
      sourceName: string;
      buffer: ArrayBuffer;
    }
  | {
      requestId: number;
      type: 'xlsx-bytes';
      sourceName: string;
      buffer: ArrayBuffer;
    }
  | {
      requestId: number;
      type: 'pasted-text';
      sourceName: string;
      text: string;
    }
  | {
      requestId: number;
      type: 'batch-inputs';
      items: BatchFileInput[];
    };

export type ComputeWorkerResponse =
  | {
      requestId: number;
      ok: true;
      result: IngestResult;
    }
  | {
      requestId: number;
      ok: true;
      type: 'batch-inputs';
      batchResult: BatchIngestOutput;
    }
  | {
      requestId: number;
      ok: false;
      error: string;
    };

/* ============================================================================
 * M3 Incremental Contracts (Mapping Overrides, Sanitized AI, Multi-Format Export)
 * ============================================================================ */

export interface ProfileOverrides {
  primaryMetricKey?: string;
  secondaryMetricKey?: string | null;
  primaryDimensionKey?: string;
  secondaryDimensionKey?: string | null;
}

export interface SanitizedColumnStat {
  label: string;
  type: ColumnType;
  nonNullCount: number;
  nullCount: number;
  uniqueCount: number;
  isDimension: boolean;
  isMetric: boolean;
  min?: number | string;
  max?: number | string;
  sum?: number;
  mean?: number;
}

export interface SanitizedChartSummary {
  title: string;
  kind: ChartKind;
  unit?: string;
  topBuckets: Array<{ label: string; value: number }>;
}

export interface SanitizedAnomalyDigest {
  rowNumber: number;
  columnLabel: string;
  value: number | null;
  deviationNote: string;
}

export interface SanitizedBusinessDigest {
  sourceName: string;
  title: string;
  rowCount: number;
  columnCount: number;
  cleanedCellCount: number;
  degradedTwoColumnMode: boolean;
  columns: SanitizedColumnStat[];
  metrics: Array<{
    label: string;
    formattedValue: string;
    value: number;
    formula?: string;
  }>;
  charts: SanitizedChartSummary[];
  anomalies: SanitizedAnomalyDigest[];
}

export interface AiEndpointConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
}

export interface InsightItem {
  id: string;
  category: 'overview' | 'concentration' | 'anomaly' | 'ai';
  title: string;
  detail: string;
}

export interface ExportedChartImage {
  id: string;
  title: string;
  subtitle?: string;
  kind: ChartKind;
  act: DashboardAct;
  dataUrl: string;
}

export interface WorkbookExportPayload {
  table: DataTable;
  dashboard: DashboardSpec;
  chartImages: ExportedChartImage[];
  insights: InsightItem[];
  aiSummaryText?: string;
  exportedAt?: string;
  overrides?: ProfileOverrides;
}

/* ============================================================================
 * M5 Incremental Contracts (Multi-File / Multi-Sheet Workspace, Append & Join)
 * ============================================================================ */

export type WorkspaceTableKind = 'imported' | 'appended' | 'joined';

export interface WorkspaceTableItem {
  id: string;
  name: string;
  sourceFile: string;
  sheetName?: string;
  table: DataTable;
  warnings: IngestWarning[];
  detectedEncoding?: 'utf-8' | 'gb18030';
  skippedHeaderRows: number;
  kind: WorkspaceTableKind;
}

export interface TableAppendResult {
  table: DataTable;
  warnings: IngestWarning[];
  sourceCount: number;
  totalRows: number;
}

export interface JoinCandidate {
  leftKey: string;
  rightKey: string;
  leftLabel: string;
  rightLabel: string;
  overlapRate: number;
  matchedLeftRows: number;
  score: number;
}

export interface TableJoinStats {
  leftRows: number;
  matchedRows: number;
  unmatchedRows: number;
  matchRate: number;
  duplicateRightKeys: number;
}

export interface TableJoinResult {
  table: DataTable;
  warnings: IngestWarning[];
  stats: TableJoinStats;
}

export interface BatchFileInput {
  sourceName: string;
  kind: 'csv-bytes' | 'xlsx-bytes';
  buffer: ArrayBuffer;
}

export interface BatchIngestSheetResult {
  sourceFile: string;
  sheetName?: string;
  table: DataTable;
  dashboard: DashboardSpec;
  warnings: IngestWarning[];
  detectedEncoding?: 'utf-8' | 'gb18030';
  skippedHeaderRows: number;
}

export interface BatchIngestFailedFile {
  sourceName: string;
  error: string;
}

export interface BatchIngestOutput {
  sheets: BatchIngestSheetResult[];
  failedFiles: BatchIngestFailedFile[];
}

export type AutoFusionPlan =
  | { strategy: 'append'; itemIds: string[]; overlap: number }
  | { strategy: 'join'; leftId: string; rightId: string; candidate: JoinCandidate }
  | { strategy: 'none'; reason: string };

/* ============================================================================
 * M6 Incremental Contracts (Progressive Chart Slicing & Frontier Focus Hints)
 * ============================================================================ */

export interface ChartAxisBounds {
  yMin?: number;
  yMax?: number;
  xMin?: number;
  xMax?: number;
}

export type ChartFocusHint =
  | {
      kind: 'cartesian';
      seriesIndex: number;
      xIndex: number;
      yValue: number;
      horizontal?: boolean;
    }
  | {
      kind: 'scatter';
      seriesIndex: number;
      x: number;
      y: number;
    }
  | {
      kind: 'pie-arc';
      startRatio: number;
      endRatio: number;
    }
  | {
      kind: 'heatmap';
      xi: number;
      yi: number;
    }
  | {
      kind: 'normalized';
      nx: number;
      ny: number;
    };

export interface ProgressiveChartFrame {
  dataset: ChartDataset;
  stepIndex: number;
  totalSteps: number;
  axisBounds?: ChartAxisBounds;
  focusHints: ChartFocusHint[];
}



