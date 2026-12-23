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

export type ChartKind =
  | 'bar'
  | 'line'
  | 'scatter'
  | 'pie'
  | 'heatmap'
  | 'treemap'
  | 'sankey';

export type SwarmEventType =
  | 'CLEAN_CELL'
  | 'CALC_METRIC'
  | 'DRAW_CHART'
  | 'FLAG_ANOMALY';

interface BaseSwarmEvent {
  id: string;
  type: SwarmEventType;
  timestamp?: number;
  cursorColor?: string;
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
  dimensionKey: string;
  metricKeys: string[];
  secondaryDimensionKey?: string;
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
}
