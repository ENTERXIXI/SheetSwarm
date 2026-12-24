import {
  graphic,
  init,
  use,
  type ComposeOption,
  type ECharts,
} from 'echarts/core';
import {
  BarChart,
  HeatmapChart,
  LineChart,
  PieChart,
  SankeyChart,
  ScatterChart,
  TreemapChart,
  type BarSeriesOption,
  type HeatmapSeriesOption,
  type LineSeriesOption,
  type PieSeriesOption,
  type SankeySeriesOption,
  type ScatterSeriesOption,
  type TreemapSeriesOption,
} from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
  type GridComponentOption,
  type LegendComponentOption,
  type TitleComponentOption,
  type TooltipComponentOption,
  type VisualMapComponentOption,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type {
  BarChartDataset,
  ChartSpec,
  ExportedChartImage,
  HeatmapChartDataset,
  LineChartDataset,
  PieChartDataset,
  SankeyChartDataset,
  ScatterChartDataset,
  TreemapChartDataset,
} from '../core/types';

use([
  BarChart,
  LineChart,
  ScatterChart,
  PieChart,
  HeatmapChart,
  TreemapChart,
  SankeyChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  TitleComponent,
  CanvasRenderer,
]);

type SheetEChartsOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | ScatterSeriesOption
  | PieSeriesOption
  | HeatmapSeriesOption
  | TreemapSeriesOption
  | SankeySeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
  | VisualMapComponentOption
  | TitleComponentOption
>;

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

const TEXT_PRIMARY = '#0f172a';
const TEXT_MUTED = '#64748b';
const GRID_LINE = '#e2e8f0';

function formatCompact(value: number, unit = ''): string {
  const abs = Math.abs(value);
  if (abs >= 10000) {
    const wan = (value / 10000).toFixed(abs >= 100000 ? 1 : 2);
    return `${wan}万${unit === '元' ? '' : unit}`;
  }
  return `${Math.round(value * 100) / 100}${unit}`;
}

function formatFull(value: number, unit = ''): string {
  const formatted = Number.isInteger(value)
    ? value.toLocaleString('en-US')
    : value.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
  return unit === '元' ? `¥${formatted}` : `${formatted}${unit}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildLineOption(
  dataset: LineChartDataset,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption {
  const unit = dataset.unit ?? '';
  return {
    animation: animate,
    animationDuration: animate ? 680 : 0,
    animationEasing: 'cubicOut',
    color: PALETTE,
    tooltip: {
      trigger: 'axis',
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      valueFormatter: (v) => formatFull(Number(v ?? 0), unit),
    },
    legend: {
      top: 4,
      right: 8,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: TEXT_MUTED, fontSize: 11 },
    },
    grid: {
      top: 38,
      left: compact ? 44 : 58,
      right: 16,
      bottom: 28,
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: dataset.categories,
      axisLine: { lineStyle: { color: GRID_LINE } },
      axisLabel: { color: TEXT_MUTED, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: GRID_LINE, type: 'dashed' } },
      axisLabel: {
        color: TEXT_MUTED,
        fontSize: 11,
        formatter: (v: number) => formatCompact(v, unit),
      },
    },
    series: dataset.series.map((s, idx) => {
      const color = s.color ?? PALETTE[idx % PALETTE.length];
      return {
        name: s.name,
        type: 'line',
        smooth: s.smooth ?? true,
        symbol: 'circle',
        symbolSize: 6,
        stack: dataset.stacked ? (s.stack ?? 'total') : undefined,
        lineStyle: { width: 2.5, color },
        itemStyle: { color, borderColor: '#ffffff', borderWidth: 1.5 },
        areaStyle: s.area
          ? {
              color: new graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: `${color}3d` },
                { offset: 1, color: `${color}05` },
              ]),
            }
          : undefined,
        data: s.values,
      };
    }),
  };
}

function buildBarOption(
  dataset: BarChartDataset,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption {
  const unit = dataset.unit ?? '';
  const horizontal = Boolean(dataset.horizontal);

  if (horizontal) {
    const reversedCats = [...dataset.categories].reverse();
    const firstSeries = dataset.series[0];
    const reversedVals = [...(firstSeries?.values ?? [])].reverse();
    const total = reversedVals.reduce((a, b) => a + b, 0);

    return {
      animation: animate,
      animationDuration: animate ? 680 : 0,
      animationEasing: 'cubicOut',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderWidth: 0,
        textStyle: { color: '#f8fafc', fontSize: 12 },
        formatter: (params: unknown) => {
          const item = Array.isArray(params) ? params[0] : params;
          if (!item || typeof item !== 'object') return '';
          const rec = item as { name?: string; value?: number };
          const val = Number(rec.value ?? 0);
          const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
          return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(rec.name ?? '')}</div>
            <div>${escapeHtml(firstSeries?.name ?? '数值')}：<b>${escapeHtml(formatFull(val, unit))}</b></div>
            <div style="color:#94a3b8">占 Top 合计：${pct}%</div>`;
        },
      },
      grid: {
        top: 14,
        left: compact ? 86 : 112,
        right: compact ? 48 : 66,
        bottom: 18,
      },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: GRID_LINE, type: 'dashed' } },
        axisLabel: {
          color: TEXT_MUTED,
          fontSize: 10,
          formatter: (v: number) => formatCompact(v, unit),
        },
      },
      yAxis: {
        type: 'category',
        data: reversedCats,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: TEXT_PRIMARY,
          fontSize: 11,
          width: compact ? 76 : 102,
          overflow: 'truncate',
        },
      },
      series: [
        {
          name: firstSeries?.name ?? '数值',
          type: 'bar',
          barMaxWidth: 18,
          data: reversedVals,
          itemStyle: {
            borderRadius: [0, 6, 6, 0],
            color: new graphic.LinearGradient(0, 0, 1, 0, [
              { offset: 0, color: '#38bdf8' },
              { offset: 1, color: firstSeries?.color ?? '#2563eb' },
            ]),
          },
          label: {
            show: true,
            position: 'right',
            color: TEXT_MUTED,
            fontSize: 11,
            formatter: (p) => formatCompact(Number(p.value ?? 0), unit),
          },
        },
      ],
    };
  }

  return {
    animation: animate,
    animationDuration: animate ? 680 : 0,
    animationEasing: 'cubicOut',
    color: PALETTE,
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [];
        if (list.length === 0) return '';
        const axisLabel = String(
          (list[0] as { axisValueLabel?: string }).axisValueLabel ?? '',
        );
        const total = list.reduce(
          (acc, cur) => acc + Number((cur as { value?: number }).value ?? 0),
          0,
        );
        const lines = list.map((entry) => {
          const item = entry as {
            marker?: string;
            seriesName?: string;
            value?: number;
          };
          const val = Number(item.value ?? 0);
          const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
          return `${item.marker ?? ''}${escapeHtml(item.seriesName ?? '')}：<b>${escapeHtml(formatFull(val, unit))}</b> <span style="color:#94a3b8">(${pct}%)</span>`;
        });
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(axisLabel)}</div>${lines.join('<br/>')}<div style="margin-top:4px;padding-top:4px;border-top:1px solid #334155;color:#cbd5e1">合计：<b>${escapeHtml(formatFull(total, unit))}</b></div>`;
      },
    },
    legend: {
      top: 4,
      right: 8,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: TEXT_MUTED, fontSize: 11 },
    },
    grid: {
      top: 38,
      left: compact ? 44 : 58,
      right: 16,
      bottom: 28,
    },
    xAxis: {
      type: 'category',
      data: dataset.categories,
      axisLine: { lineStyle: { color: GRID_LINE } },
      axisLabel: { color: TEXT_MUTED, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: GRID_LINE, type: 'dashed' } },
      axisLabel: {
        color: TEXT_MUTED,
        fontSize: 11,
        formatter: (v: number) => formatCompact(v, unit),
      },
    },
    series: dataset.series.map((s, idx) => {
      const color = s.color ?? PALETTE[idx % PALETTE.length];
      const isTopOfStack = idx === dataset.series.length - 1;
      return {
        name: s.name,
        type: 'bar',
        barMaxWidth: 26,
        stack: dataset.stacked ? (s.stack ?? 'total') : undefined,
        itemStyle: {
          color,
          borderRadius: dataset.stacked
            ? isTopOfStack
              ? [4, 4, 0, 0]
              : [0, 0, 0, 0]
            : [4, 4, 0, 0],
        },
        data: s.values,
      };
    }),
  };
}

function buildScatterOption(
  dataset: ScatterChartDataset,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption {
  const groups = Array.from(new Set(dataset.points.map((p) => p.group)));
  const maxSize = Math.max(...dataset.points.map((p) => p.size), 1);

  return {
    animation: animate,
    animationDuration: animate ? 680 : 0,
    color: PALETTE,
    tooltip: {
      trigger: 'item',
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      formatter: (param: unknown) => {
        const rec = param as {
          value?: [number, number, number, string];
          seriesName?: string;
        };
        const [x, y, size, name] = rec.value ?? [0, 0, 0, ''];
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(String(name ?? ''))}</div>
          <div>分组：${escapeHtml(rec.seriesName ?? '')}</div>
          <div>${escapeHtml(dataset.xLabel)}：<b>${escapeHtml(formatFull(x, dataset.xUnit ?? ''))}</b></div>
          <div>${escapeHtml(dataset.yLabel)}：<b>${escapeHtml(formatFull(y, dataset.yUnit ?? ''))}</b></div>
          <div>${escapeHtml(dataset.sizeLabel)}：<b>${escapeHtml(formatFull(size, '元'))}</b></div>`;
      },
    },
    legend: {
      top: 4,
      right: 8,
      icon: 'circle',
      itemWidth: 9,
      itemHeight: 9,
      textStyle: { color: TEXT_MUTED, fontSize: 11 },
    },
    grid: {
      top: 38,
      left: compact ? 42 : 54,
      right: 18,
      bottom: 34,
    },
    xAxis: {
      type: 'value',
      name: dataset.xLabel,
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: TEXT_MUTED, fontSize: 11 },
      splitLine: { lineStyle: { color: GRID_LINE, type: 'dashed' } },
      axisLabel: { color: TEXT_MUTED, fontSize: 10 },
    },
    yAxis: {
      type: 'value',
      name: dataset.yLabel,
      nameTextStyle: { color: TEXT_MUTED, fontSize: 11 },
      splitLine: { lineStyle: { color: GRID_LINE, type: 'dashed' } },
      axisLabel: {
        color: TEXT_MUTED,
        fontSize: 10,
        formatter: (v: number) => `${v}${dataset.yUnit ?? ''}`,
      },
    },
    series: groups.map((group, idx) => {
      const color = PALETTE[idx % PALETTE.length];
      return {
        name: group,
        type: 'scatter',
        symbolSize: (val: number[]) => {
          const ratio = Math.sqrt(Math.max(val[2] ?? 0, 0) / maxSize);
          return Math.round(12 + ratio * (compact ? 22 : 30));
        },
        itemStyle: {
          color: `${color}c8`,
          borderColor: color,
          borderWidth: 1.5,
          shadowBlur: 10,
          shadowColor: `${color}38`,
        },
        data: dataset.points
          .filter((p) => p.group === group)
          .map((p) => [p.x, p.y, p.size, p.name]),
      };
    }),
  };
}

function buildPieOption(
  dataset: PieChartDataset,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption {
  const unit = dataset.unit ?? '';
  const total = dataset.slices.reduce((a, s) => a + s.value, 0);

  return {
    animation: animate,
    animationDuration: animate ? 720 : 0,
    color: dataset.slices.map((s, idx) => s.color ?? PALETTE[idx % PALETTE.length]),
    title:
      dataset.donut && (dataset.centerValue || dataset.centerLabel)
        ? {
            text: dataset.centerValue ?? '',
            subtext: dataset.centerLabel ?? '',
            left: 'center',
            top: compact ? '38%' : '40%',
            itemGap: 4,
            textStyle: {
              color: TEXT_PRIMARY,
              fontSize: compact ? 18 : 22,
              fontWeight: 700,
            },
            subtextStyle: {
              color: TEXT_MUTED,
              fontSize: 11,
            },
          }
        : undefined,
    tooltip: {
      trigger: 'item',
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      formatter: (param: unknown) => {
        const rec = param as { name?: string; value?: number; percent?: number };
        const val = Number(rec.value ?? 0);
        const pct =
          rec.percent !== undefined
            ? rec.percent.toFixed(1)
            : total > 0
              ? ((val / total) * 100).toFixed(1)
              : '0.0';
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(rec.name ?? '')}</div>
          <div>金额：<b>${escapeHtml(formatFull(val, unit))}</b></div>
          <div style="color:#94a3b8">占比：${pct}%</div>`;
      },
    },
    legend: {
      bottom: 2,
      left: 'center',
      icon: 'circle',
      itemWidth: 9,
      itemHeight: 9,
      textStyle: { color: TEXT_MUTED, fontSize: 11 },
    },
    series: [
      {
        type: 'pie',
        radius: dataset.donut ? ['54%', '76%'] : ['0%', '72%'],
        center: ['50%', '46%'],
        avoidLabelOverlap: true,
        itemStyle: {
          borderRadius: 6,
          borderColor: '#ffffff',
          borderWidth: 2,
        },
        label: {
          show: !compact,
          color: TEXT_MUTED,
          fontSize: 11,
          formatter: '{b} {d}%',
        },
        labelLine: {
          show: !compact,
          length: 10,
          length2: 8,
        },
        data: dataset.slices.map((s) => ({ name: s.name, value: s.value })),
      },
    ],
  };
}

function buildHeatmapOption(
  dataset: HeatmapChartDataset,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption {
  const unit = dataset.unit ?? '';
  const total = dataset.cells.reduce((a, c) => a + c[2], 0);

  return {
    animation: animate,
    animationDuration: animate ? 650 : 0,
    tooltip: {
      position: 'top',
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      formatter: (param: unknown) => {
        const rec = param as { value?: [number, number, number] };
        const [xi, yi, val] = rec.value ?? [0, 0, 0];
        const xName = dataset.xLabels[xi] ?? '';
        const yName = dataset.yLabels[yi] ?? '';
        const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(yName)} × ${escapeHtml(xName)}</div>
          <div>汇总：<b>${escapeHtml(formatFull(val, unit))}</b></div>
          <div style="color:#94a3b8">占全局：${pct}%</div>`;
      },
    },
    grid: {
      top: 14,
      left: compact ? 58 : 74,
      right: 16,
      bottom: 42,
    },
    xAxis: {
      type: 'category',
      data: dataset.xLabels,
      splitArea: { show: true },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: TEXT_MUTED, fontSize: 10 },
    },
    yAxis: {
      type: 'category',
      data: dataset.yLabels,
      splitArea: { show: true },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: TEXT_PRIMARY, fontSize: 11 },
    },
    visualMap: {
      min: dataset.min,
      max: Math.max(dataset.max, dataset.min + 1),
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 2,
      itemWidth: 10,
      itemHeight: compact ? 84 : 120,
      textStyle: { color: TEXT_MUTED, fontSize: 10 },
      inRange: {
        color: ['#eff6ff', '#bfdbfe', '#60a5fa', '#2563eb', '#1d4ed8'],
      },
    },
    series: [
      {
        type: 'heatmap',
        data: dataset.cells,
        itemStyle: {
          borderColor: '#ffffff',
          borderWidth: 2,
          borderRadius: 4,
        },
        label: {
          show: true,
          fontSize: compact ? 9 : 11,
          fontWeight: 600,
          color: '#0f172a',
          textBorderColor: 'rgba(255, 255, 255, 0.78)',
          textBorderWidth: 2,
          formatter: (p) => {
            const arr = p.value as [number, number, number];
            const val = arr?.[2] ?? 0;
            return val > 0 ? formatCompact(val, unit) : '-';
          },
        },
      },
    ],
  };
}

function buildTreemapOption(
  dataset: TreemapChartDataset,
  animate: boolean,
): SheetEChartsOption {
  const unit = dataset.unit ?? '';
  const total = dataset.nodes.reduce((a, n) => a + n.value, 0);

  return {
    animation: animate,
    animationDuration: animate ? 680 : 0,
    color: PALETTE,
    tooltip: {
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      formatter: (param: unknown) => {
        const rec = param as {
          name?: string;
          value?: number;
          treePathInfo?: Array<{ name?: string }>;
        };
        const val = Number(rec.value ?? 0);
        const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
        const path = (rec.treePathInfo ?? [])
          .slice(1)
          .map((n) => n.name)
          .filter(Boolean)
          .join(' / ');
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(path || rec.name || '')}</div>
          <div>汇总：<b>${escapeHtml(formatFull(val, unit))}</b></div>
          <div style="color:#94a3b8">占比：${pct}%</div>`;
      },
    },
    series: [
      {
        type: 'treemap',
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        left: 6,
        right: 6,
        top: 6,
        bottom: 6,
        upperLabel: {
          show: true,
          height: 22,
          color: '#ffffff',
          fontWeight: 600,
          fontSize: 11,
          padding: [2, 6],
        },
        itemStyle: {
          borderColor: '#ffffff',
          borderWidth: 2,
          gapWidth: 2,
          borderRadius: 4,
        },
        levels: [
          {
            itemStyle: { borderColor: '#f8fafc', borderWidth: 3, gapWidth: 3 },
          },
          {
            colorSaturation: [0.45, 0.78],
            itemStyle: { borderColor: '#ffffff', borderWidth: 1.5, gapWidth: 1 },
          },
        ],
        data: dataset.nodes,
      },
    ],
  };
}

function buildSankeyOption(
  dataset: SankeyChartDataset,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption {
  const unit = dataset.unit ?? '';
  const layer0Names = new Set(
    dataset.nodes.filter((n) => n.depth === 0).map((n) => n.name),
  );
  const totalFlow = dataset.links
    .filter((l) => layer0Names.has(l.source))
    .reduce((a, l) => a + l.value, 0);

  return {
    animation: animate,
    animationDuration: animate ? 760 : 0,
    tooltip: {
      trigger: 'item',
      backgroundColor: 'rgba(15, 23, 42, 0.94)',
      borderWidth: 0,
      textStyle: { color: '#f8fafc', fontSize: 12 },
      formatter: (param: unknown) => {
        const rec = param as {
          dataType?: string;
          name?: string;
          value?: number;
          data?: { source?: string; target?: string; value?: number };
        };
        const val = Number(rec.value ?? rec.data?.value ?? 0);
        const pct = totalFlow > 0 ? ((val / totalFlow) * 100).toFixed(1) : '0.0';
        if (rec.dataType === 'edge' && rec.data) {
          return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(rec.data.source ?? '')} → ${escapeHtml(rec.data.target ?? '')}</div>
            <div>流向金额：<b>${escapeHtml(formatFull(val, unit))}</b></div>
            <div style="color:#94a3b8">占总量：${pct}%</div>`;
        }
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(rec.name ?? '')}</div>
          <div>节点总流量：<b>${escapeHtml(formatFull(val, unit))}</b></div>
          <div style="color:#94a3b8">占总量：${pct}%</div>`;
      },
    },
    series: [
      {
        type: 'sankey',
        left: compact ? 8 : 16,
        right: compact ? 54 : 78,
        top: 12,
        bottom: 12,
        nodeWidth: 14,
        nodeGap: 10,
        draggable: false,
        emphasis: { focus: 'adjacency' },
        label: {
          color: TEXT_PRIMARY,
          fontSize: compact ? 10 : 11,
          fontWeight: 500,
        },
        lineStyle: {
          color: 'gradient',
          curveness: 0.48,
          opacity: 0.42,
        },
        data: dataset.nodes.map((n, idx) => ({
          name: n.name,
          depth: n.depth,
          itemStyle: {
            color: n.color ?? PALETTE[idx % PALETTE.length],
            borderRadius: 3,
          },
        })),
        links: dataset.links,
      },
    ],
  };
}

function buildChartOption(
  spec: ChartSpec,
  animate: boolean,
  compact: boolean,
): SheetEChartsOption | null {
  const dataset = spec.dataset;
  if (!dataset) {
    return null;
  }

  switch (dataset.kind) {
    case 'line':
      return buildLineOption(dataset, animate, compact);
    case 'bar':
      return buildBarOption(dataset, animate, compact);
    case 'scatter':
      return buildScatterOption(dataset, animate, compact);
    case 'pie':
      return buildPieOption(dataset, animate, compact);
    case 'heatmap':
      return buildHeatmapOption(dataset, animate, compact);
    case 'treemap':
      return buildTreemapOption(dataset, animate);
    case 'sankey':
      return buildSankeyOption(dataset, animate, compact);
  }
}

interface ManagedChart {
  container: HTMLElement;
  instance: ECharts;
  spec: ChartSpec;
  compact: boolean;
}

interface PendingChart {
  container: HTMLElement;
  spec: ChartSpec;
  animate: boolean;
}

export class ChartManager {
  private readonly charts = new Map<string, ManagedChart>();
  private readonly pending = new Map<string, PendingChart>();
  private readonly observedElements = new Set<HTMLElement>();
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;

  constructor() {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleResizeAndFlush();
      });
    }
  }

  public renderChart(
    container: HTMLElement,
    spec: ChartSpec,
    animate: boolean,
  ): void {
    this.observe(container);

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      this.pending.set(spec.id, { container, spec, animate });
      return;
    }

    this.pending.delete(spec.id);
    const compact = rect.width < 360;
    const option = buildChartOption(spec, animate, compact);
    if (!option) {
      return;
    }

    const existing = this.charts.get(spec.id);
    let instance: ECharts;
    if (existing && existing.container === container) {
      instance = existing.instance;
    } else {
      if (existing) {
        existing.instance.dispose();
      }
      instance = init(container, undefined, { renderer: 'canvas' });
      this.charts.set(spec.id, { container, instance, spec, compact });
    }

    this.charts.set(spec.id, { container, instance, spec, compact });
    instance.setOption(option, { notMerge: true });
    instance.resize();
  }

  public resizeAll(): void {
    this.scheduleResizeAndFlush();
  }

  public exportChartDataUrl(chartId: string, pixelRatio = 2): string | null {
    const entry = this.charts.get(chartId);
    if (!entry) {
      return null;
    }
    return entry.instance.getDataURL({
      type: 'png',
      pixelRatio,
      backgroundColor: '#ffffff',
    });
  }

  public disposeAll(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const entry of this.charts.values()) {
      entry.instance.dispose();
    }
    this.charts.clear();
    this.pending.clear();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    this.observedElements.clear();
  }

  private observe(element: HTMLElement): void {
    if (!this.resizeObserver || this.observedElements.has(element)) {
      return;
    }
    this.resizeObserver.observe(element);
    this.observedElements.add(element);
  }

  private scheduleResizeAndFlush(): void {
    if (this.rafId !== null) {
      return;
    }
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;

      // Flush any charts that were waiting for non-zero dimensions
      for (const [id, task] of Array.from(this.pending.entries())) {
        const rect = task.container.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          this.pending.delete(id);
          this.renderChart(task.container, task.spec, task.animate);
        } else if (!task.container.isConnected) {
          this.pending.delete(id);
        }
      }

      // Resize active visible charts and re-apply compact layout if breakpoint changed
      for (const entry of this.charts.values()) {
        if (!entry.container.isConnected) {
          continue;
        }
        const rect = entry.container.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const nextCompact = rect.width < 360;
          if (nextCompact !== entry.compact) {
            const option = buildChartOption(entry.spec, false, nextCompact);
            if (option) {
              entry.instance.setOption(option, { notMerge: true });
            }
            entry.compact = nextCompact;
          }
          entry.instance.resize();
        }
      }
    });
  }
}

/**
 * Render all dashboard charts offscreen in a fixed 760×420 container (immune to inactive
 * `display: none` tabs or narrow mobile viewports), export 2x PNG Data URLs with animation
 * disabled, and immediately dispose instances & remove temporary DOM nodes.
 */
export function exportAllChartsOffscreen(
  specs: ChartSpec[],
  width = 760,
  height = 420,
  pixelRatio = 2,
): ExportedChartImage[] {
  if (typeof document === 'undefined' || !document.body) {
    return [];
  }

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.width = `${width}px`;
  host.style.height = `${height}px`;
  host.style.opacity = '0';
  host.style.pointerEvents = 'none';
  host.style.zIndex = '-1';
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);

  const exported: ExportedChartImage[] = [];

  try {
    for (const spec of specs) {
      if (!spec.dataset) {
        continue;
      }
      const option = buildChartOption(spec, false, false);
      if (!option) {
        continue;
      }

      const box = document.createElement('div');
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
      host.appendChild(box);

      let instance: ECharts | null = null;
      try {
        instance = init(box, undefined, {
          renderer: 'canvas',
          width,
          height,
        });
        instance.setOption(option, { notMerge: true });
        const dataUrl = instance.getDataURL({
          type: 'png',
          pixelRatio,
          backgroundColor: '#ffffff',
        });
        if (dataUrl) {
          exported.push({
            id: spec.id,
            title: spec.title,
            subtitle: spec.subtitle,
            kind: spec.kind,
            act: spec.act ?? 2,
            dataUrl,
          });
        }
      } finally {
        if (instance) {
          instance.dispose();
        }
        box.remove();
      }
    }
  } finally {
    host.remove();
  }

  return exported;
}

