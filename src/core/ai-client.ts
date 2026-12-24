/**
 * M3 Sanitized AI Business Insight Engine (Pure TypeScript, zero DOM/Window/Canvas/localStorage/node:*).
 *
 * Privacy Redline:
 * `buildSanitizedDigest()` NEVER reads `table.rows` and NEVER forwards free-text string cells,
 * remarks, or raw audit values. Only column schemas, numeric/date stats, KPI summaries,
 * top-5 aggregated chart buckets, and numeric anomaly deviations are included.
 */

import type {
  AiEndpointConfig,
  ChartSpec,
  DashboardSpec,
  DataTable,
  FlagAnomalyEvent,
  InsightItem,
  SanitizedAnomalyDigest,
  SanitizedBusinessDigest,
  SanitizedChartSummary,
  SanitizedColumnStat,
} from './types';

export interface StreamInsightCallbacks {
  onDelta?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface AiPresetEndpoint {
  id: 'deepseek' | 'openai' | 'ollama';
  label: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
}

export const AI_ENDPOINT_PRESETS: readonly AiPresetEndpoint[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
  },
];

function round2(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function extractTopChartBuckets(
  chart: ChartSpec,
  limit = 5,
): { unit?: string; topBuckets: Array<{ label: string; value: number }> } {
  const ds = chart.dataset;
  if (!ds) {
    return { topBuckets: [] };
  }

  switch (ds.kind) {
    case 'pie': {
      const sorted = [...ds.slices]
        .sort((a, b) => b.value - a.value)
        .slice(0, limit)
        .map((s) => ({ label: s.name, value: round2(s.value) }));
      return { unit: ds.unit, topBuckets: sorted };
    }

    case 'bar': {
      const totals = ds.categories.map((cat, idx) => {
        const sum = ds.series.reduce((acc, s) => acc + (s.values[idx] ?? 0), 0);
        return { label: cat, value: round2(sum) };
      });
      totals.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
      return { unit: ds.unit, topBuckets: totals.slice(0, limit) };
    }

    case 'line': {
      const firstSeries = ds.series[0];
      const items = ds.categories.map((cat, idx) => ({
        label: cat,
        value: round2(firstSeries?.values[idx] ?? 0),
      }));
      return { unit: ds.unit, topBuckets: items.slice(-limit) };
    }

    case 'treemap': {
      const sorted = [...ds.nodes]
        .sort((a, b) => b.value - a.value)
        .slice(0, limit)
        .map((n) => ({ label: n.name, value: round2(n.value) }));
      return { unit: ds.unit, topBuckets: sorted };
    }

    case 'sankey': {
      const sorted = [...ds.links]
        .sort((a, b) => b.value - a.value)
        .slice(0, limit)
        .map((l) => ({
          label: `${l.source} → ${l.target}`,
          value: round2(l.value),
        }));
      return { unit: ds.unit, topBuckets: sorted };
    }

    case 'heatmap': {
      const sorted = [...ds.cells]
        .sort((a, b) => Math.abs(b[2]) - Math.abs(a[2]))
        .slice(0, limit)
        .map(([xi, yi, val]) => ({
          label: `${ds.yLabels[yi] ?? ''} × ${ds.xLabels[xi] ?? ''}`,
          value: round2(val),
        }));
      return { unit: ds.unit, topBuckets: sorted };
    }

    case 'scatter': {
      // Aggregate by group name only so individual row labels/notes are never leaked
      const byGroup = new Map<string, number>();
      for (const pt of ds.points) {
        byGroup.set(pt.group, (byGroup.get(pt.group) ?? 0) + pt.size);
      }
      const sorted = Array.from(byGroup.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([label, value]) => ({ label, value: round2(value) }));
      return { unit: ds.xUnit ?? ds.yUnit, topBuckets: sorted };
    }
  }
}

/**
 * Construct a strictly sanitized business digest from table metadata and dashboard stats.
 * NEVER reads `table.rows` and NEVER includes raw string cell values or remark text.
 */
export function buildSanitizedDigest(
  table: DataTable,
  dashboard: DashboardSpec,
): SanitizedBusinessDigest {
  const colByKey = new Map(table.columns.map((c) => [c.key, c]));
  const profileByKey = new Map(dashboard.profiles.map((p) => [p.key, p]));

  const columns: SanitizedColumnStat[] = dashboard.profiles.map((p) => {
    const isNumericOrDate =
      p.inferredType === 'currency' ||
      p.inferredType === 'number' ||
      p.inferredType === 'percent' ||
      p.inferredType === 'date';

    const stat: SanitizedColumnStat = {
      label: p.label,
      type: p.inferredType,
      nonNullCount: p.nonNullCount,
      nullCount: p.nullCount,
      uniqueCount: p.uniqueCount,
      isDimension: p.isDimension,
      isMetric: p.isMetric,
    };

    if (isNumericOrDate) {
      if (p.min !== undefined) stat.min = p.min;
      if (p.max !== undefined) stat.max = p.max;
      if (p.sum !== undefined) stat.sum = p.sum;
      if (p.mean !== undefined) stat.mean = p.mean;
    }

    return stat;
  });

  const charts: SanitizedChartSummary[] = dashboard.charts.map((chart) => {
    const { unit, topBuckets } = extractTopChartBuckets(chart, 5);
    return {
      title: chart.title,
      kind: chart.kind,
      unit,
      topBuckets,
    };
  });

  const anomalyEvents = dashboard.events.filter(
    (e): e is FlagAnomalyEvent => e.type === 'FLAG_ANOMALY',
  );

  const anomalies: SanitizedAnomalyDigest[] = anomalyEvents.map((evt) => {
    const col = colByKey.get(evt.columnKey);
    const prof = profileByKey.get(evt.columnKey);
    const numericVal =
      typeof evt.value === 'number' && Number.isFinite(evt.value)
        ? evt.value
        : null;

    let deviationNote = '检测到显著统计偏离';
    if (numericVal !== null) {
      if (col?.type === 'percent') {
        const pctStr = `${round2(numericVal * 100).toFixed(1)}%`;
        const meanStr =
          prof?.mean !== undefined
            ? `（列均值 ${round2(prof.mean * 100).toFixed(1)}%）`
            : '';
        deviationNote = `百分比指标异常值为 ${pctStr}${meanStr}`;
      } else if (prof?.mean !== undefined && Math.abs(prof.mean) > 1e-9) {
        const ratio = round2(((numericVal - prof.mean) / Math.abs(prof.mean)) * 100);
        const sign = ratio >= 0 ? '+' : '';
        deviationNote = `数值 ${round2(numericVal)} 偏离列均值 ${round2(prof.mean)}（${sign}${ratio}%）`;
      } else {
        deviationNote = `异常数值 ${round2(numericVal)} 超过 2σ 预警阈值`;
      }
    }

    return {
      rowNumber: evt.rowIndex + 1,
      columnLabel: col?.label ?? prof?.label ?? evt.columnKey,
      value: numericVal,
      deviationNote,
    };
  });

  const cleanedCellCount = table.auditLogs.filter(
    (log) => log.rule !== 'header_skip',
  ).length;

  return {
    sourceName: table.sourceName,
    title: dashboard.title,
    rowCount: dashboard.rowCount,
    columnCount: dashboard.columnCount,
    cleanedCellCount,
    degradedTwoColumnMode: Boolean(dashboard.degradedTwoColumnMode),
    columns,
    metrics: dashboard.metrics.map((m) => ({
      label: m.label,
      formattedValue: m.formattedValue,
      value: m.value,
      formula: m.formula,
    })),
    charts,
    anomalies,
  };
}

/**
 * Generate 3 deterministic, zero-API-key Chinese executive insights strictly from DashboardSpec.
 */
export function buildLocalDeterministicInsights(
  dashboard: DashboardSpec,
): InsightItem[] {
  const kpiHighlights = dashboard.metrics
    .slice(0, 4)
    .map((m) => `${m.label} ${m.formattedValue}`)
    .join('，');

  const modeNote = dashboard.degradedTwoColumnMode
    ? '当前为 2 列极简结构，已自动收敛为核心占比与排行视图。'
    : `共自动构建 ${dashboard.charts.length} 张多维交互图表覆盖趋势、结构与流向分析。`;

  const overviewItem: InsightItem = {
    id: 'local-insight-overview',
    category: 'overview',
    title: '核心盘面总览',
    detail: `本次共分析「${dashboard.sourceName}」${dashboard.rowCount.toLocaleString('en-US')} 行 × ${dashboard.columnCount} 列有效数据，核心指标表现：${kpiHighlights || '已完成基础盘点'}。${modeNote}`,
  };

  // Concentration analysis from primary share chart (prefer pie, fallback to bar / treemap)
  const shareChart =
    dashboard.charts.find((c) => c.dataset?.kind === 'pie') ??
    dashboard.charts.find((c) => c.dataset?.kind === 'bar') ??
    dashboard.charts.find((c) => c.dataset?.kind === 'treemap');

  let concentrationDetail = '当前维度分布数据量较少，建议结合明细表核对各分类贡献度。';
  if (shareChart) {
    const { topBuckets } = extractTopChartBuckets(shareChart, 10);
    const positiveBuckets = topBuckets.filter((b) => b.value > 0);
    const total = positiveBuckets.reduce((acc, b) => acc + b.value, 0);
    if (positiveBuckets.length > 0 && total > 0) {
      const top1 = positiveBuckets[0];
      const top1Pct = round2((top1.value / total) * 100);
      const top3Count = Math.min(3, positiveBuckets.length);
      const top3Sum = positiveBuckets
        .slice(0, top3Count)
        .reduce((acc, b) => acc + b.value, 0);
      const top3Pct = round2((top3Sum / total) * 100);
      const riskHint =
        top1Pct >= 45 || top3Pct >= 75
          ? '头部集中度较高，需关注核心项波动对整体盘面的牵引风险。'
          : '各分类贡献相对均衡，具备较好的抗单点波动韧性。';

      concentrationDetail = `在「${shareChart.title}」维度下，首位「${top1.label}」占比约 ${top1Pct.toFixed(1)}%，前 ${top3Count} 项合计贡献 ${top3Pct.toFixed(1)}%。${riskHint}`;
    }
  }

  const concentrationItem: InsightItem = {
    id: 'local-insight-concentration',
    category: 'concentration',
    title: '头部结构集中度',
    detail: concentrationDetail,
  };

  // Anomaly & review recommendations
  const anomalies = dashboard.events.filter(
    (e): e is FlagAnomalyEvent => e.type === 'FLAG_ANOMALY',
  );
  const cleanCount = dashboard.events.filter((e) => e.type === 'CLEAN_CELL').length;

  let anomalyDetail: string;
  if (anomalies.length > 0) {
    const rowsList = anomalies.map((a) => `第 ${a.rowIndex + 1} 行`).join('、');
    const leadReason = anomalies[0].reason;
    anomalyDetail = `系统通过确定性 2σ / 跌幅阈值共捕获 ${anomalies.length} 处异动（${rowsList}）。重点关注：${leadReason} 建议优先核对原始业务凭证与口径一致性。`;
  } else {
    anomalyDetail = `全部 ${dashboard.rowCount.toLocaleString('en-US')} 行数据未触发 >2σ 极值或 <-10% 剧烈下跌预警，整体数值运行平稳${cleanCount > 0 ? `（已自动校准 ${cleanCount} 处代表性脏格式）` : ''}，建议持续跟踪尾部波动。`;
  }

  const anomalyItem: InsightItem = {
    id: 'local-insight-anomaly',
    category: 'anomaly',
    title: '异动风险与复核建议',
    detail: anomalyDetail,
  };

  return [overviewItem, concentrationItem, anomalyItem];
}

function buildAiMessages(digest: SanitizedBusinessDigest): Array<{
  role: 'system' | 'user';
  content: string;
}> {
  return [
    {
      role: 'system',
      content:
        '你是 SheetSwarm 的中文资深经营分析顾问。你只能严格依据用户提供的脱敏统计摘要 JSON 输出结论，绝不可编造不存在的数值。请用清晰、克制的中文 Markdown 输出 3 个简明板块：1) 核心盘面结论；2) 结构集中度与增长机会；3) 异动复核与落地动作建议。总字数控制在 350 字以内。',
    },
    {
      role: 'user',
      content: `以下是 100% 脱敏后的本地统计摘要（不含任何原始明细行），请生成中文经营洞察：\n${JSON.stringify(digest)}`,
    },
  ];
}

function extractDeltaFromChunk(parsed: unknown): string {
  if (!parsed || typeof parsed !== 'object') {
    return '';
  }
  const obj = parsed as {
    choices?: Array<{
      delta?: { content?: string | null };
      message?: { content?: string | null };
      text?: string | null;
    }>;
  };
  const first = obj.choices?.[0];
  if (!first) {
    return '';
  }
  if (typeof first.delta?.content === 'string') {
    return first.delta.content;
  }
  if (typeof first.message?.content === 'string') {
    return first.message.content;
  }
  if (typeof first.text === 'string') {
    return first.text;
  }
  return '';
}

function isLocalhostEndpoint(baseUrl: string): boolean {
  return /(?:localhost|127\.0\.0\.1)(?::\d+)?/i.test(baseUrl);
}

/**
 * Stream executive insights from an OpenAI-compatible `/chat/completions` endpoint
 * (supports SSE `data: {...}` streams as well as standard non-streaming JSON responses).
 */
export async function streamBusinessInsights(
  config: AiEndpointConfig,
  digest: SanitizedBusinessDigest,
  callbacks: StreamInsightCallbacks = {},
): Promise<string> {
  const baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
  const model = config.model.trim();
  if (!baseUrl) {
    throw new Error('请先填写 OpenAI 兼容接口地址（Base URL）。');
  }
  if (!model) {
    throw new Error('请先填写模型名称（Model）。');
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
  };
  const apiKey = config.apiKey?.trim();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: callbacks.signal,
      body: JSON.stringify({
        model,
        stream: true,
        temperature: config.temperature ?? 0.3,
        max_tokens: config.maxTokens ?? 700,
        messages: buildAiMessages(digest),
      }),
    });
  } catch (err) {
    if (
      callbacks.signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new Error('已中止 AI 洞察生成。');
    }
    if (isLocalhostEndpoint(baseUrl)) {
      throw new Error(
        `无法连接本地模型服务（${baseUrl}）。若使用 Ollama，请确认服务已启动并设置环境变量 OLLAMA_ORIGINS="*" 后重试。`,
      );
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `请求 AI 接口失败（可能为网络异常或服务端未开启浏览器 CORS 跨域）：${detail}`,
    );
  }

  if (!response.ok) {
    let errDetail = '';
    try {
      const txt = await response.text();
      errDetail = txt.slice(0, 220);
    } catch {
      errDetail = '';
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`AI 接口鉴权失败（HTTP ${response.status}），请检查 API Key 是否有效。`);
    }
    throw new Error(
      `AI 接口返回异常状态 HTTP ${response.status}${errDetail ? `：${errDetail}` : ''}`,
    );
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const body = response.body;

  // Non-streaming JSON response compatibility
  if (contentType.includes('application/json') || !body || typeof body.getReader !== 'function') {
    const rawText = await response.text();
    const trimmed = rawText.trim();
    if (!trimmed) {
      throw new Error('AI 接口返回了空响应，请检查模型配置后重试。');
    }

    // Some proxies send SSE text without text/event-stream content-type
    if (trimmed.startsWith('data:')) {
      let full = '';
      for (const line of trimmed.split(/\r?\n/)) {
        const cleanLine = line.trim();
        if (!cleanLine.startsWith('data:')) continue;
        const payload = cleanLine.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const delta = extractDeltaFromChunk(JSON.parse(payload));
          if (delta) {
            full += delta;
            callbacks.onDelta?.(delta);
          }
        } catch {
          // Ignore malformed SSE comment/keepalive chunk
        }
      }
      if (!full) {
        throw new Error('未能从 AI 响应流中提取有效文本内容。');
      }
      return full;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('AI 接口返回了无法解析的响应格式。');
    }
    const text = extractDeltaFromChunk(parsed);
    if (!text) {
      throw new Error('AI 接口响应中未包含有效的洞察内容。');
    }
    callbacks.onDelta?.(text);
    return text;
  }

  // Standard SSE stream decoding
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let sawSsePrefix = false;
  let rawFallback = '';
  const MAX_FALLBACK_CHARS = 65536;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      const chunkText = decoder.decode(value, { stream: true });
      if (!sawSsePrefix && rawFallback.length < MAX_FALLBACK_CHARS) {
        rawFallback += chunkText.slice(0, MAX_FALLBACK_CHARS - rawFallback.length);
      }
      buffer += chunkText;

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) {
          continue;
        }
        if (trimmed.startsWith('data:')) {
          sawSsePrefix = true;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') {
            continue;
          }
          try {
            const delta = extractDeltaFromChunk(JSON.parse(payload));
            if (delta) {
              fullText += delta;
              callbacks.onDelta?.(delta);
            }
          } catch {
            // Skip incomplete or non-JSON SSE line
          }
        }
      }
    }

    const flushed = decoder.decode();
    if (!sawSsePrefix && flushed && rawFallback.length < MAX_FALLBACK_CHARS) {
      rawFallback += flushed.slice(0, MAX_FALLBACK_CHARS - rawFallback.length);
    }
    buffer += flushed;
    const tail = buffer.trim();
    if (tail && tail.startsWith('data:')) {
      sawSsePrefix = true;
      const payload = tail.slice(5).trim();
      if (payload && payload !== '[DONE]') {
        try {
          const delta = extractDeltaFromChunk(JSON.parse(payload));
          if (delta) {
            fullText += delta;
            callbacks.onDelta?.(delta);
          }
        } catch {
          // ignore
        }
      }
    }

    if (!sawSsePrefix && rawFallback.trim()) {
      // Fallback: server ignored stream:true and returned a single- or multi-line JSON body without application/json header
      try {
        const delta = extractDeltaFromChunk(JSON.parse(rawFallback.trim()));
        if (delta) {
          fullText += delta;
          callbacks.onDelta?.(delta);
        }
      } catch {
        // ignore
      }
    }
  } catch (err) {
    if (
      callbacks.signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new Error('已中止 AI 洞察生成。');
    }
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  if (!fullText.trim()) {
    throw new Error('AI 响应流已结束，但未返回任何文本内容，请检查模型配置。');
  }

  return fullText;
}
