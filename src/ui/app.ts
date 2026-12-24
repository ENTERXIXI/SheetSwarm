import {
  AI_ENDPOINT_PRESETS,
  buildLocalDeterministicInsights,
  buildSanitizedDigest,
  streamBusinessInsights,
} from '../core/ai-client';
import { buildOfflineHtmlSnapshot } from '../core/html-snapshot';
import { getPresetBundle, listPresetBundles } from '../core/presets';
import { buildDashboardFromTable } from '../core/profiler';
import type {
  AiEndpointConfig,
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  DashboardAct,
  DashboardSpec,
  DataTable,
  FlagAnomalyEvent,
  IngestResult,
  InsightItem,
  MetricSummary,
  PresetId,
  ProfileOverrides,
  SwarmEvent,
  WorkbookExportPayload,
} from '../core/types';
import { ChartManager, exportAllChartsOffscreen } from '../engines/charts';
import { exportDashboardToLongPng } from '../engines/png-exporter';
import {
  SwarmCanvasEngine,
  type SwarmSpeed,
  type SwarmStatus,
} from '../engines/swarm-canvas';
import { ComputeClient } from '../worker/client';
import {
  columnLetter,
  createWorkspaceDom,
  formatCellDisplay,
  hideIngestBanner,
  populateCellContent,
  renderAnomalyPopover,
  renderBiGrid,
  renderKpiStrip,
  renderLocalInsightsList,
  renderMappingDrawerOptions,
  renderSheetTable,
  setCustomPresetOption,
  showIngestBanner,
  updateKpiCardLit,
  updateTogglePlayButton,
  type WorkspaceDom,
} from './views';

type RunMode = 'showcase' | 'instant';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024; // 20MB
const SUPPORTED_TEXT_EXTS = new Set(['csv', 'tsv', 'txt']);
const SUPPORTED_XLSX_EXTS = new Set(['xlsx']);
const AI_STORAGE_KEY = 'sheetswarm.ai.endpoint.v1';

export interface SheetSwarmAppHandle {
  destroy: () => void;
}

function escapeAttrValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function getFileExtension(filename: string): string {
  const parts = filename.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function sanitizeExportBaseName(sourceName: string): string {
  const stripped = sourceName.replace(/\.(csv|tsv|txt|xlsx)$/i, '').trim();
  const safe = stripped.replace(/[\\/:*?"<>|]+/g, '_');
  return safe || 'SheetSwarm_报告';
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function loadSavedAiConfig(): AiEndpointConfig | null {
  try {
    const raw = window.localStorage.getItem(AI_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AiEndpointConfig>;
    if (typeof parsed.baseUrl === 'string' && typeof parsed.model === 'string') {
      return {
        baseUrl: parsed.baseUrl,
        model: parsed.model,
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      };
    }
  } catch {
    // Ignore storage access errors (e.g. private browsing restrictions)
  }
  return null;
}

function saveAiConfig(config: AiEndpointConfig): void {
  try {
    window.localStorage.setItem(
      AI_STORAGE_KEY,
      JSON.stringify({
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey ?? '',
      }),
    );
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function clearSavedAiConfig(): void {
  try {
    window.localStorage.removeItem(AI_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) {
    return false;
  }
  if (el.isContentEditable) {
    return true;
  }
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
}

function looksLikeTabularPaste(text: string): boolean {
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    return false;
  }
  return lines.some((l) => l.includes('\t') || l.includes(',') || l.includes(';'));
}

export function mountSheetSwarmApp(root: HTMLElement): SheetSwarmAppHandle {
  const allPresets = listPresetBundles();
  let currentPresetId: PresetId = 'ecommerce';
  const initialBundle = getPresetBundle(currentPresetId);

  let currentTable: DataTable = initialBundle.table;
  let currentDashboard: DashboardSpec = initialBundle.dashboard;
  let currentMetaLabel = '确定性算术校验';
  let isCustomDataset = false;
  let currentOverrides: ProfileOverrides | null = null;
  let currentLocalInsights: InsightItem[] = [];
  let currentAiSummary = '';
  let activeAiAbort: AbortController | null = null;
  let isExporting = false;

  let runMode: RunMode = 'showcase';
  let currentAct: DashboardAct = 1;
  let speed: SwarmSpeed = 1;
  let dragDepth = 0;

  const dom: WorkspaceDom = createWorkspaceDom(root, allPresets, currentPresetId);
  const chartManager = new ChartManager();
  const computeClient = new ComputeClient();

  // Per-dataset live state
  let chartRefs = new Map<string, { card: HTMLElement; canvasBox: HTMLElement }>();
  let chartSpecMap = new Map<string, ChartSpec>();
  let metricMap = new Map<string, MetricSummary>();
  let columnMap = new Map<string, ColumnMeta>();
  let auditMap = new Map<string, CleanAuditEntry>();

  const filledRows = new Set<number>();
  let visibleSheetRowIndices: number[] = [];
  const cleanedCells = new Set<string>();
  const litMetrics = new Set<string>();
  const drawnCharts = new Set<string>();
  const flaggedAnomalies = new Map<string, FlagAnomalyEvent>();
  const flaggedAnomalyList: FlagAnomalyEvent[] = [];
  let activeAnomaly: FlagAnomalyEvent | null = null;
  let fxPulseTimer: number | null = null;

  const swarm = new SwarmCanvasEngine({
    host: dom.overlayHost,
    resolveTargetRect: (event) => resolveTargetRect(event),
    resolveSecondaryRect: (event) => resolveSecondaryRect(event),
    onEventApply: (event) => applySwarmEvent(event),
    onActChange: (act) => switchAct(act),
    onStatusChange: (status) => updateStatusUi(status),
  });

  function pulseFxBar(cellRef: string, formulaText: string): void {
    dom.fxCellRef.textContent = cellRef;
    dom.fxFormula.textContent = formulaText;
    dom.fxBar.classList.add('is-pulsing');
    if (fxPulseTimer !== null) {
      window.clearTimeout(fxPulseTimer);
    }
    fxPulseTimer = window.setTimeout(() => {
      dom.fxBar.classList.remove('is-pulsing');
      fxPulseTimer = null;
    }, 360);
  }

  function queryCellElement(cellKey: string): HTMLTableCellElement | null {
    const selector = `[data-cell="${escapeAttrValue(cellKey)}"]`;
    return dom.sheetTbody.querySelector<HTMLTableCellElement>(selector);
  }

  function scrollCellIntoSheetView(el: HTMLElement): DOMRect {
    const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const outOfView =
      rect.top < wrapRect.top ||
      rect.bottom > wrapRect.bottom ||
      rect.left < wrapRect.left ||
      rect.right > wrapRect.right;
    if (outOfView) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return el.getBoundingClientRect();
  }

  function resolveTargetRect(event: SwarmEvent): DOMRect | null {
    if (event.type === 'FILL_CELL') {
      const colKey = event.columnKey ?? currentTable.columns[0]?.key ?? '';
      const cell =
        queryCellElement(`${event.rowIndex}:${colKey}`) ??
        dom.sheetTbody.querySelector<HTMLElement>(
          `tr[data-row-index="${event.rowIndex}"]`,
        );
      if (cell) {
        return scrollCellIntoSheetView(cell);
      }
      return null;
    }

    if (event.type === 'CLEAN_CELL' || event.type === 'FLAG_ANOMALY') {
      const cell = queryCellElement(`${event.rowIndex}:${event.columnKey}`);
      if (cell) {
        return scrollCellIntoSheetView(cell);
      }
      return null;
    }

    if (event.type === 'CALC_METRIC') {
      const card = dom.kpiStrip.querySelector<HTMLElement>(
        `[data-metric-id="${escapeAttrValue(event.metricId)}"]`,
      );
      if (card) {
        const rect = card.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return rect;
        }
      }
      return dom.fxBar.getBoundingClientRect();
    }

    if (event.type === 'DRAW_CHART') {
      const ref = chartRefs.get(event.chartId);
      if (ref) {
        const panel = ref.card.closest<HTMLElement>('.act-panel');
        if (panel) {
          const panelRect = panel.getBoundingClientRect();
          const cardRect = ref.card.getBoundingClientRect();
          const outOfView =
            cardRect.top < panelRect.top ||
            cardRect.bottom > panelRect.bottom ||
            cardRect.left < panelRect.left ||
            cardRect.right > panelRect.right;
          if (outOfView) {
            ref.card.scrollIntoView({
              block: 'nearest',
              inline: 'nearest',
              behavior: 'auto',
            });
          }
        }
        const rect = ref.card.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return rect;
        }
      }
      return null;
    }

    return null;
  }

  function resolveSecondaryRect(event: SwarmEvent): DOMRect | null {
    if (event.type !== 'CALC_METRIC' || !event.columnKey) {
      return null;
    }
    const cells = dom.sheetTbody.querySelectorAll<HTMLTableCellElement>(
      `td[data-col-key="${escapeAttrValue(event.columnKey)}"]`,
    );
    if (cells.length === 0) {
      return null;
    }

    const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
    const theadRect = dom.sheetThead.getBoundingClientRect();
    const visibleTop = Math.max(wrapRect.top, theadRect.bottom);
    const visibleBottom = wrapRect.bottom;
    const visibleLeft = wrapRect.left;
    const visibleRight = wrapRect.right;

    let minLeft = Infinity;
    let minTop = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;

    for (const cell of cells) {
      const r = cell.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        continue;
      }
      if (r.bottom <= visibleTop || r.top >= visibleBottom) {
        continue;
      }
      if (r.right <= visibleLeft || r.left >= visibleRight) {
        continue;
      }
      minLeft = Math.min(minLeft, Math.max(r.left, visibleLeft));
      minTop = Math.min(minTop, Math.max(r.top, visibleTop));
      maxRight = Math.max(maxRight, Math.min(r.right, visibleRight));
      maxBottom = Math.max(maxBottom, Math.min(r.bottom, visibleBottom));
    }

    if (!Number.isFinite(minLeft) || maxRight <= minLeft || maxBottom <= minTop) {
      return null;
    }
    return new DOMRect(minLeft, minTop, maxRight - minLeft, maxBottom - minTop);
  }

  function switchAct(act: DashboardAct): void {
    currentAct = act;
    for (const [panelAct, panel] of dom.actPanels.entries()) {
      panel.classList.toggle('is-active', panelAct === act);
    }
    for (const [tabAct, tabBtn] of dom.sheetTabs.entries()) {
      tabBtn.classList.toggle('is-active', tabAct === act);
    }

    // Lazily render drawn charts belonging to the newly visible act panel & resize
    if (act === 2 || act === 3) {
      for (const chartId of drawnCharts) {
        const spec = chartSpecMap.get(chartId);
        const ref = chartRefs.get(chartId);
        if (spec && ref && (spec.act ?? 2) === act) {
          chartManager.renderChart(ref.canvasBox, spec, false);
        }
      }
      chartManager.resizeAll();
    }
  }

  function setInstantReadyFormula(): void {
    if (fxPulseTimer !== null) {
      window.clearTimeout(fxPulseTimer);
      fxPulseTimer = null;
    }
    dom.fxBar.classList.remove('is-pulsing');
    dom.fxCellRef.textContent = 'READY';
    dom.fxFormula.textContent = `=SWARM.READY("${currentTable.sourceName}", ${currentTable.rows.length}行×${currentTable.columns.length}列)`;
  }

  function openAnomaly(evt: FlagAnomalyEvent): void {
    activeAnomaly = evt;
    renderAnomalyPopover(dom, activeAnomaly, flaggedAnomalyList, openAnomaly);
  }

  function revealRowInTable(rowIdx: number, justFilled: boolean): void {
    const row = currentTable.rows[rowIdx];
    if (!row) {
      return;
    }
    filledRows.add(rowIdx);
    for (const col of currentTable.columns) {
      const key = `${rowIdx}:${col.key}`;
      const td = queryCellElement(key);
      if (!td) {
        continue;
      }
      const audit = auditMap.get(key);
      const isPendingClean =
        audit !== undefined &&
        currentDashboard.events.some(
          (e) =>
            e.type === 'CLEAN_CELL' &&
            e.rowIndex === rowIdx &&
            e.columnKey === col.key,
        );
      const isCleaned =
        cleanedCells.has(key) || (audit !== undefined && !isPendingClean);
      populateCellContent(
        td,
        row[col.key],
        col,
        audit,
        isCleaned,
        flaggedAnomalies.get(key),
        true,
        justFilled,
      );
    }
  }

  function ensureAllRowsFilled(): void {
    for (const rIdx of visibleSheetRowIndices) {
      if (!filledRows.has(rIdx)) {
        revealRowInTable(rIdx, false);
      }
    }
    for (let i = 0; i < currentTable.rows.length; i++) {
      filledRows.add(i);
    }
  }

  function applySwarmEvent(event: SwarmEvent): void {
    switch (event.type) {
      case 'FILL_CELL': {
        if (event.revealAllRemaining) {
          for (const rIdx of visibleSheetRowIndices) {
            if (!filledRows.has(rIdx)) {
              revealRowInTable(rIdx, true);
            }
          }
          for (let i = 0; i < currentTable.rows.length; i++) {
            filledRows.add(i);
          }
          if (runMode === 'showcase' && !swarm.isReducedMotion()) {
            const lastCol = columnLetter(Math.max(currentTable.columns.length - 1, 0));
            pulseFxBar(
              'FILL',
              `=FILL_RANGE(A2:${lastCol}${currentTable.rows.length + 1})  // 补齐全部 ${currentTable.rows.length} 行明细`,
            );
          }
        } else {
          const targetRows =
            event.rowIndices && event.rowIndices.length > 0
              ? event.rowIndices
              : [event.rowIndex];
          for (const rIdx of targetRows) {
            revealRowInTable(rIdx, true);
          }
          if (runMode === 'showcase' && !swarm.isReducedMotion()) {
            const col =
              (event.columnKey ? columnMap.get(event.columnKey) : undefined) ??
              currentTable.columns[0];
            const colIdx = col?.originalIndex ?? 0;
            const cellRef = `${columnLetter(colIdx)}${event.rowIndex + 2}`;
            const rawVal = col ? currentTable.rows[event.rowIndex]?.[col.key] : '';
            const formatted = col ? formatCellDisplay(rawVal, col) : String(rawVal ?? '');
            pulseFxBar(cellRef, `=INPUT(${cellRef}, "${formatted}")`);
          }
        }
        break;
      }

      case 'CLEAN_CELL': {
        const key = `${event.rowIndex}:${event.columnKey}`;
        filledRows.add(event.rowIndex);
        cleanedCells.add(key);

        const col = columnMap.get(event.columnKey);
        const colIdx = col?.originalIndex ?? 0;
        const cellRef = `${columnLetter(colIdx)}${event.rowIndex + 2}`;
        const formatted = col
          ? formatCellDisplay(event.cleanedValue, col)
          : String(event.cleanedValue ?? '');
        if (runMode === 'showcase' && !swarm.isReducedMotion()) {
          pulseFxBar(
            cellRef,
            `=CLEAN_${event.rule.toUpperCase()}("${String(event.rawValue)}") → ${formatted}`,
          );
        }

        const td = queryCellElement(key);
        if (td && col) {
          populateCellContent(
            td,
            event.cleanedValue,
            col,
            auditMap.get(key),
            true,
            flaggedAnomalies.get(key),
            true,
            false,
          );
        }
        break;
      }

      case 'CALC_METRIC': {
        litMetrics.add(event.metricId);
        const metric = metricMap.get(event.metricId);
        if (metric) {
          updateKpiCardLit(dom.kpiStrip, metric);
          if (runMode === 'showcase' && !swarm.isReducedMotion()) {
            pulseFxBar(
              'KPI',
              `${metric.formula ?? '=AGG()'}  // ${metric.label}: ${metric.formattedValue}`,
            );
          }
        }
        break;
      }

      case 'FLAG_ANOMALY': {
        const key = `${event.rowIndex}:${event.columnKey}`;
        filledRows.add(event.rowIndex);
        if (!flaggedAnomalies.has(key)) {
          flaggedAnomalies.set(key, event);
          flaggedAnomalyList.push(event);
        }

        const col = columnMap.get(event.columnKey);
        const colIdx = col?.originalIndex ?? 0;
        if (runMode === 'showcase' && !swarm.isReducedMotion()) {
          pulseFxBar(
            `${columnLetter(colIdx)}${event.rowIndex + 2}`,
            `=ANOMALY_FLAG(${columnLetter(colIdx)}${event.rowIndex + 2})  // ${event.reason}`,
          );
        }

        const td = queryCellElement(key);
        if (td && col) {
          populateCellContent(
            td,
            currentTable.rows[event.rowIndex]?.[event.columnKey] ?? event.value,
            col,
            auditMap.get(key),
            cleanedCells.has(key),
            event,
            true,
            false,
          );
        }

        openAnomaly(event);
        break;
      }

      case 'DRAW_CHART': {
        drawnCharts.add(event.chartId);
        const spec = chartSpecMap.get(event.chartId);
        const ref = chartRefs.get(event.chartId);
        if (spec && ref) {
          ref.card.classList.remove('is-pending');
          ref.card.classList.add('is-drawn');
          const chartAct = spec.act ?? 2;
          if (runMode === 'showcase' && !swarm.isReducedMotion()) {
            pulseFxBar(
              `ACT${chartAct}`,
              `=CHART.${spec.kind.toUpperCase()}("${spec.title}")`,
            );
            if (chartAct === currentAct) {
              chartManager.renderChart(ref.canvasBox, spec, true);
            }
          } else if (chartAct === currentAct) {
            chartManager.renderChart(ref.canvasBox, spec, false);
          }
        }
        break;
      }
    }
  }

  function updateStatusUi(status: SwarmStatus): void {
    dom.statusText.textContent = status.activeLabel;
    dom.statusCounter.textContent = `${status.appliedCount}/${status.totalCount}`;

    dom.statusPill.classList.toggle('is-playing', status.state === 'playing');
    dom.statusPill.classList.toggle('is-paused', status.state === 'paused');

    updateTogglePlayButton(dom.togglePlayBtn, status.state === 'paused');

    if (status.state === 'completed') {
      ensureAllRowsFilled();
      if (runMode === 'instant' || swarm.isReducedMotion()) {
        setInstantReadyFormula();
      }
    }
  }

  function hydrateDataset(
    table: DataTable,
    dashboard: DashboardSpec,
    metaLabel = '确定性算术校验',
    startImmediately = true,
  ): void {
    currentTable = table;
    currentDashboard = dashboard;
    currentMetaLabel = metaLabel;

    chartManager.disposeAll();
    filledRows.clear();
    cleanedCells.clear();
    litMetrics.clear();
    drawnCharts.clear();
    flaggedAnomalies.clear();
    flaggedAnomalyList.length = 0;
    activeAnomaly = null;

    chartSpecMap = new Map(dashboard.charts.map((c) => [c.id, c]));
    metricMap = new Map(dashboard.metrics.map((m) => [m.id, m]));
    columnMap = new Map(table.columns.map((c) => [c.key, c]));
    auditMap = new Map(
      table.auditLogs
        .filter((a) => a.rule !== 'header_skip')
        .map((a) => [`${a.rowIndex}:${a.columnKey}`, a]),
    );

    const highlightRowIndices = new Set<number>();
    const scheduledCleanKeys = new Set<string>();
    let hasFillEvents = false;
    for (const evt of dashboard.events) {
      if (evt.type === 'FILL_CELL') {
        hasFillEvents = true;
      } else if (evt.type === 'CLEAN_CELL') {
        highlightRowIndices.add(evt.rowIndex);
        scheduledCleanKeys.add(`${evt.rowIndex}:${evt.columnKey}`);
      } else if (evt.type === 'FLAG_ANOMALY') {
        highlightRowIndices.add(evt.rowIndex);
      }
    }

    const useProgressiveFill =
      startImmediately &&
      runMode === 'showcase' &&
      !swarm.isReducedMotion() &&
      hasFillEvents;

    if (!useProgressiveFill) {
      for (let i = 0; i < table.rows.length; i++) {
        filledRows.add(i);
      }
    }

    renderKpiStrip(dom.kpiStrip, dashboard.metrics, litMetrics);
    const renderSummary = renderSheetTable(
      dom.sheetThead,
      dom.sheetTbody,
      table,
      cleanedCells,
      flaggedAnomalies,
      highlightRowIndices,
      scheduledCleanKeys,
      filledRows,
    );
    visibleSheetRowIndices = renderSummary.visibleRowIndices;
    renderAnomalyPopover(dom, null, [], openAnomaly);

    if (renderSummary.isTruncated) {
      const truncationText = `大表 DOM 保护已启用：已展示 ${renderSummary.shownRowCount} 代表性行 / 共 ${renderSummary.totalRowCount.toLocaleString('en-US')} 行，全量已参与确定性计算`;
      dom.sheetTruncationBar.textContent = truncationText;
      dom.sheetTruncationBar.classList.add('is-visible');
      dom.footerMeta.textContent = `${table.sourceName} · 已展示 ${renderSummary.shownRowCount} 行 / 共 ${renderSummary.totalRowCount.toLocaleString('en-US')} 行（全量参与计算） · ${metaLabel}`;
    } else {
      dom.sheetTruncationBar.textContent = '';
      dom.sheetTruncationBar.classList.remove('is-visible');
      dom.footerMeta.textContent = `${table.sourceName} · ${table.rows.length} 行 × ${table.columns.length} 列 · ${metaLabel}`;
    }

    const act2Charts = dashboard.charts.filter((c) => (c.act ?? 2) === 2);
    const act3Charts = dashboard.charts.filter((c) => c.act === 3);
    const refs2 = renderBiGrid(dom.act2Grid, act2Charts);
    const refs3 = renderBiGrid(dom.act3Grid, act3Charts);
    chartRefs = new Map([...refs2.entries(), ...refs3.entries()]);

    // Refresh M3 local deterministic insights & mapping drawer options
    currentLocalInsights = buildLocalDeterministicInsights(dashboard);
    renderLocalInsightsList(dom.aiLocalList, currentLocalInsights);
    renderMappingDrawerOptions(dom, table, dashboard, currentOverrides);

    dom.fxCellRef.textContent = 'A1';
    dom.fxFormula.textContent = `=SWARM.LOAD("${table.sourceName}")`;

    switchAct(1);
    swarm.load(dashboard.events);
    swarm.setSpeed(speed);

    if (startImmediately) {
      if (runMode === 'instant' || swarm.isReducedMotion()) {
        swarm.instantFinish();
        ensureAllRowsFilled();
        switchAct(1);
        setInstantReadyFormula();
      } else {
        swarm.play();
      }
    }
  }

  function resetAiSummaryState(): void {
    if (activeAiAbort) {
      activeAiAbort.abort();
      activeAiAbort = null;
    }
    currentAiSummary = '';
    dom.aiStreamOutput.classList.remove('is-error');
    dom.aiStreamOutput.textContent =
      '配置下方 OpenAI 兼容接口（或本地 Ollama）后，点击「生成 AI 洞察」即可流式输出中文深度建议。';
    dom.aiStreamStatus.textContent = '未生成';
    dom.aiGenerateBtn.disabled = false;
    dom.aiAbortBtn.disabled = true;
  }

  function loadPreset(presetId: PresetId, startImmediately = true): void {
    currentPresetId = presetId;
    isCustomDataset = false;
    currentOverrides = null;
    resetAiSummaryState();
    setCustomPresetOption(dom.presetSelect, null);
    dom.presetSelect.value = presetId;
    hideIngestBanner(dom);

    const preset = getPresetBundle(presetId);
    hydrateDataset(preset.table, preset.dashboard, '内置确定性预设', startImmediately);
  }

  function presentIngestResult(result: IngestResult): void {
    isCustomDataset = true;
    currentOverrides = null;
    resetAiSummaryState();

    const parts: string[] = [];
    if (result.detectedEncoding === 'gb18030') {
      parts.push('编码：GB18030 自动转码');
    } else if (result.detectedEncoding === 'utf-8') {
      parts.push('编码：UTF-8');
    }
    if (result.skippedHeaderRows > 0) {
      parts.push(`已跳过顶部 ${result.skippedHeaderRows} 行表头说明`);
    }
    const cleanCount = result.table.auditLogs.filter(
      (l) => l.rule !== 'header_skip',
    ).length;
    if (cleanCount > 0) {
      parts.push(`清洗校准 ${cleanCount} 处脏单元格`);
    }
    if (result.dashboard.degradedTwoColumnMode) {
      parts.push('已启用 2 列极简看板优雅降级');
    }

    const summaryWarnings = result.warnings.filter(
      (w) => w.code === 'SUMMARY_ROW_STRIPPED' || w.code === 'XLSX_SHEET_SELECTED',
    );
    for (const w of summaryWarnings) {
      parts.push(w.message);
    }

    const hasNotice =
      result.detectedEncoding === 'gb18030' ||
      result.skippedHeaderRows > 0 ||
      result.dashboard.degradedTwoColumnMode ||
      result.warnings.length > 0;

    if (hasNotice) {
      const tone =
        result.dashboard.degradedTwoColumnMode || result.skippedHeaderRows > 0
          ? 'warn'
          : 'info';
      const badge = result.dashboard.degradedTwoColumnMode
        ? '2 列降级适配'
        : result.detectedEncoding === 'gb18030'
          ? 'GB18030 转码'
          : '导入完成';
      showIngestBanner(
        dom,
        tone,
        badge,
        `已解析「${result.table.sourceName}」（${result.table.rows.length} 行 × ${result.table.columns.length} 列）· ${parts.join('；')}`,
      );
    } else {
      showIngestBanner(
        dom,
        'info',
        '导入成功',
        `已解析「${result.table.sourceName}」（${result.table.rows.length} 行 × ${result.table.columns.length} 列），100% 本地确定性计算完成。`,
      );
    }

    const metaBits: string[] = [];
    if (result.detectedEncoding === 'gb18030') {
      metaBits.push('GB18030');
    }
    if (result.dashboard.degradedTwoColumnMode) {
      metaBits.push('2列自适应模式');
    }
    metaBits.push(computeClient.isUsingWorker() ? '后台 Worker 计算' : '本地异步计算');

    setCustomPresetOption(dom.presetSelect, result.table.sourceName);
    hydrateDataset(result.table, result.dashboard, metaBits.join(' · '), true);
  }

  async function ingestFile(file: File): Promise<void> {
    if (file.size > MAX_IMPORT_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(1);
      showIngestBanner(
        dom,
        'error',
        '文件超限',
        `「${file.name}」大小为 ${mb} MB，超出 20 MB 单文件上限，请拆分后导入。`,
      );
      return;
    }

    const ext = getFileExtension(file.name);
    const isText = SUPPORTED_TEXT_EXTS.has(ext);
    const isXlsx = SUPPORTED_XLSX_EXTS.has(ext);

    if (!isText && !isXlsx) {
      showIngestBanner(
        dom,
        'error',
        '不支持的格式',
        `暂不支持「${file.name}」（.${ext || '未知'}），请导入 .csv / .tsv / .txt / .xlsx 表格文件，或直接 Ctrl/Cmd+V 粘贴表格。`,
      );
      return;
    }

    dom.statusText.textContent = `正在后台解析 ${file.name}…`;
    dom.fxCellRef.textContent = 'LOAD';
    dom.fxFormula.textContent = `=SWARM.IMPORT("${file.name}")`;

    try {
      const buffer = await file.arrayBuffer();
      const result = isXlsx
        ? await computeClient.parseXlsxBytes(buffer, file.name)
        : await computeClient.parseCsvBytes(buffer, file.name);

      if (!result) {
        return; // Discarded stale concurrent request
      }
      presentIngestResult(result);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '文件解析失败，请检查表格格式后重试。';
      showIngestBanner(dom, 'error', '解析失败', `${file.name}：${msg}`);
      dom.statusText.textContent = '导入解析失败 · 已保留当前看板';
      setInstantReadyFormula();
    }
  }

  async function ingestPastedText(text: string): Promise<void> {
    const byteSize = new TextEncoder().encode(text).byteLength;
    if (byteSize > MAX_IMPORT_BYTES) {
      showIngestBanner(
        dom,
        'error',
        '剪贴板超限',
        '粘贴内容超过 20 MB 上限，请减少行数后重试。',
      );
      return;
    }

    dom.statusText.textContent = '正在后台解析剪贴板表格…';
    dom.fxCellRef.textContent = 'PASTE';
    dom.fxFormula.textContent = '=SWARM.PASTE("剪贴板数据.tsv")';

    try {
      const result = await computeClient.parsePastedText(text, '剪贴板数据.tsv');
      if (!result) {
        return;
      }
      presentIngestResult(result);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '剪贴板数据解析失败，请确认粘贴了有效表格。';
      showIngestBanner(dom, 'error', '粘贴解析失败', msg);
      dom.statusText.textContent = '粘贴解析失败 · 已保留当前看板';
      setInstantReadyFormula();
    }
  }

  // ---------------- Event Bindings ----------------
  dom.presetSelect.addEventListener('change', () => {
    const val = dom.presetSelect.value;
    if (val === '__custom__') {
      return;
    }
    loadPreset(val as PresetId, true);
  });

  dom.importBtn.addEventListener('click', () => {
    dom.fileInput.click();
  });

  dom.fileInput.addEventListener('change', () => {
    const file = dom.fileInput.files?.[0];
    dom.fileInput.value = '';
    if (file) {
      void ingestFile(file);
    }
  });

  dom.ingestBannerCloseBtn.addEventListener('click', () => {
    hideIngestBanner(dom);
  });

  dom.replayBtn.addEventListener('click', () => {
    runMode = 'showcase';
    dom.modeShowcaseBtn.classList.add('is-active');
    dom.modeInstantBtn.classList.remove('is-active');
    hydrateDataset(currentTable, currentDashboard, currentMetaLabel, true);
  });

  dom.togglePlayBtn.addEventListener('click', () => {
    if (dom.statusPill.classList.contains('is-paused')) {
      swarm.resume();
    } else if (dom.statusPill.classList.contains('is-playing')) {
      swarm.pause();
    } else {
      runMode = 'showcase';
      dom.modeShowcaseBtn.classList.add('is-active');
      dom.modeInstantBtn.classList.remove('is-active');
      hydrateDataset(currentTable, currentDashboard, currentMetaLabel, true);
    }
  });

  for (const [spd, btn] of dom.speedButtons.entries()) {
    btn.addEventListener('click', () => {
      speed = spd;
      swarm.setSpeed(spd);
      for (const [otherSpd, otherBtn] of dom.speedButtons.entries()) {
        otherBtn.classList.toggle('is-active', otherSpd === spd);
      }
    });
  }

  dom.modeShowcaseBtn.addEventListener('click', () => {
    if (runMode === 'showcase') {
      return;
    }
    runMode = 'showcase';
    dom.modeShowcaseBtn.classList.add('is-active');
    dom.modeInstantBtn.classList.remove('is-active');
    hydrateDataset(currentTable, currentDashboard, currentMetaLabel, true);
  });

  dom.modeInstantBtn.addEventListener('click', () => {
    runMode = 'instant';
    dom.modeInstantBtn.classList.add('is-active');
    dom.modeShowcaseBtn.classList.remove('is-active');
    const keepAct = currentAct;
    swarm.instantFinish();
    ensureAllRowsFilled();
    switchAct(keepAct);
    setInstantReadyFormula();
  });

  for (const [act, tabBtn] of dom.sheetTabs.entries()) {
    tabBtn.addEventListener('click', () => {
      swarm.jumpToAct(act);
      if (act > 1) {
        ensureAllRowsFilled();
      }
      if (runMode === 'instant' || swarm.isReducedMotion()) {
        for (const spec of currentDashboard.charts) {
          if ((spec.act ?? 2) === act && !drawnCharts.has(spec.id)) {
            drawnCharts.add(spec.id);
            const ref = chartRefs.get(spec.id);
            if (ref) {
              ref.card.classList.remove('is-pending');
              ref.card.classList.add('is-drawn');
              chartManager.renderChart(ref.canvasBox, spec, false);
            }
          }
        }
      }
      chartManager.resizeAll();
    });
  }

  dom.anomalyCloseBtn.addEventListener('click', () => {
    activeAnomaly = null;
    dom.anomalyPopover.classList.remove('is-open');
  });

  // Allow clicking any flagged anomaly cell in Act 1 to re-open its attribution card
  dom.sheetTbody.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-cell]',
    );
    if (!target) {
      return;
    }
    const cellKey = target.getAttribute('data-cell');
    if (!cellKey) {
      return;
    }
    const anomaly = flaggedAnomalies.get(cellKey);
    if (anomaly) {
      openAnomaly(anomaly);
    }
  });

  // ---------------- M3: Mapping Drawer, AI Insights & Export Wiring ----------------
  function closeExportMenu(): void {
    dom.exportWrap.classList.remove('is-open');
    dom.exportBtn.setAttribute('aria-expanded', 'false');
  }

  function openMappingDrawer(): void {
    closeExportMenu();
    closeAiModal();
    renderMappingDrawerOptions(dom, currentTable, currentDashboard, currentOverrides);
    dom.mappingBackdrop.classList.add('is-open');
    dom.mappingDrawer.classList.add('is-open');
  }

  function closeMappingDrawer(): void {
    dom.mappingBackdrop.classList.remove('is-open');
    dom.mappingDrawer.classList.remove('is-open');
  }

  function openAiModal(): void {
    closeExportMenu();
    closeMappingDrawer();
    renderLocalInsightsList(dom.aiLocalList, currentLocalInsights);
    dom.aiBackdrop.classList.add('is-open');
    dom.aiModal.classList.add('is-open');
  }

  function closeAiModal(): void {
    dom.aiBackdrop.classList.remove('is-open');
    dom.aiModal.classList.remove('is-open');
  }

  // Hydrate optional saved AI endpoint config (only when user previously opted in)
  const savedAi = loadSavedAiConfig();
  if (savedAi) {
    dom.aiBaseUrlInput.value = savedAi.baseUrl;
    dom.aiModelInput.value = savedAi.model;
    dom.aiApiKeyInput.value = savedAi.apiKey ?? '';
    dom.aiRememberCheckbox.checked = true;
  } else {
    dom.aiBaseUrlInput.value = AI_ENDPOINT_PRESETS[0].baseUrl;
    dom.aiModelInput.value = AI_ENDPOINT_PRESETS[0].defaultModel;
  }

  dom.mappingBtn.addEventListener('click', () => {
    openMappingDrawer();
  });
  dom.mappingCloseBtn.addEventListener('click', closeMappingDrawer);
  dom.mappingBackdrop.addEventListener('click', closeMappingDrawer);

  dom.mappingApplyBtn.addEventListener('click', () => {
    const pMetric = dom.mappingPrimaryMetric.value;
    const sMetric = dom.mappingSecondaryMetric.value;
    const pDim = dom.mappingPrimaryDim.value;
    const sDim = dom.mappingSecondaryDim.value;

    const nextOverrides: ProfileOverrides = {
      primaryMetricKey: pMetric || undefined,
      secondaryMetricKey:
        sMetric === '__none__' ? null : sMetric || undefined,
      primaryDimensionKey: pDim || undefined,
      secondaryDimensionKey:
        sDim === '__none__' ? null : sDim || undefined,
    };

    const hasExplicitOverride =
      nextOverrides.primaryMetricKey !== undefined ||
      nextOverrides.secondaryMetricKey !== undefined ||
      nextOverrides.primaryDimensionKey !== undefined ||
      nextOverrides.secondaryDimensionKey !== undefined;

    currentOverrides = hasExplicitOverride ? nextOverrides : null;
    resetAiSummaryState();
    const recomputed = buildDashboardFromTable(
      currentTable,
      currentOverrides ?? undefined,
    );
    const metaLabel = currentOverrides
      ? '口径已手动微调 · 确定性重算'
      : currentMetaLabel;
    closeMappingDrawer();
    hydrateDataset(currentTable, recomputed, metaLabel, true);
    showIngestBanner(
      dom,
      'info',
      '口径已更新',
      '已按自定义指标与维度全量重算 KPI、图表与异动归因。',
    );
  });

  dom.mappingResetBtn.addEventListener('click', () => {
    currentOverrides = null;
    resetAiSummaryState();
    closeMappingDrawer();
    if (!isCustomDataset) {
      const preset = getPresetBundle(currentPresetId);
      hydrateDataset(preset.table, preset.dashboard, '内置确定性预设', true);
    } else {
      const recomputed = buildDashboardFromTable(currentTable);
      const label = computeClient.isUsingWorker() ? '后台 Worker 计算' : '本地异步计算';
      hydrateDataset(currentTable, recomputed, label, true);
    }
    showIngestBanner(dom, 'info', '已恢复自动推荐', '指标与分类维度已恢复为系统自动推荐口径。');
  });

  dom.aiBtn.addEventListener('click', () => {
    openAiModal();
  });
  dom.aiCloseBtn.addEventListener('click', closeAiModal);
  dom.aiBackdrop.addEventListener('click', closeAiModal);

  for (const preset of AI_ENDPOINT_PRESETS) {
    const btn = dom.aiPresetButtons.get(preset.id);
    btn?.addEventListener('click', () => {
      dom.aiBaseUrlInput.value = preset.baseUrl;
      dom.aiModelInput.value = preset.defaultModel;
      if (!preset.requiresKey) {
        dom.aiApiKeyInput.value = '';
      }
    });
  }

  dom.aiRememberCheckbox.addEventListener('change', () => {
    if (!dom.aiRememberCheckbox.checked) {
      clearSavedAiConfig();
    } else {
      saveAiConfig({
        baseUrl: dom.aiBaseUrlInput.value.trim(),
        model: dom.aiModelInput.value.trim(),
        apiKey: dom.aiApiKeyInput.value.trim(),
      });
    }
  });

  dom.aiClearKeyBtn.addEventListener('click', () => {
    dom.aiApiKeyInput.value = '';
    dom.aiRememberCheckbox.checked = false;
    clearSavedAiConfig();
    dom.aiStreamStatus.textContent = '已清除本地保存密钥';
  });

  dom.aiAbortBtn.addEventListener('click', () => {
    if (activeAiAbort) {
      activeAiAbort.abort();
    }
  });

  dom.aiGenerateBtn.addEventListener('click', async () => {
    const config: AiEndpointConfig = {
      baseUrl: dom.aiBaseUrlInput.value.trim(),
      model: dom.aiModelInput.value.trim(),
      apiKey: dom.aiApiKeyInput.value.trim() || undefined,
    };

    if (dom.aiRememberCheckbox.checked) {
      saveAiConfig(config);
    } else {
      clearSavedAiConfig();
    }

    if (activeAiAbort) {
      activeAiAbort.abort();
    }
    const controller = new AbortController();
    activeAiAbort = controller;

    dom.aiGenerateBtn.disabled = true;
    dom.aiAbortBtn.disabled = false;
    dom.aiStreamOutput.classList.remove('is-error');
    dom.aiStreamOutput.textContent = '正在构造 100% 脱敏统计摘要并连接模型…';
    dom.aiStreamStatus.textContent = '流式生成中…';

    try {
      const digest = buildSanitizedDigest(currentTable, currentDashboard);
      let streamed = '';
      const finalText = await streamBusinessInsights(config, digest, {
        signal: controller.signal,
        onDelta: (chunk) => {
          if (activeAiAbort !== controller) {
            return;
          }
          if (!streamed) {
            dom.aiStreamOutput.textContent = '';
          }
          streamed += chunk;
          dom.aiStreamOutput.textContent = streamed;
          dom.aiStreamOutput.scrollTop = dom.aiStreamOutput.scrollHeight;
        },
      });
      if (activeAiAbort !== controller) {
        return;
      }
      currentAiSummary = finalText;
      dom.aiStreamOutput.textContent = finalText;
      dom.aiStreamStatus.textContent = '生成完成（将随导出写入报告）';
    } catch (err) {
      if (activeAiAbort !== controller) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'AI 洞察生成失败，请检查配置。';
      dom.aiStreamOutput.classList.add('is-error');
      dom.aiStreamOutput.textContent = msg;
      dom.aiStreamStatus.textContent = controller.signal.aborted ? '已中止' : '请求异常';
    } finally {
      if (activeAiAbort === controller) {
        activeAiAbort = null;
        dom.aiGenerateBtn.disabled = false;
        dom.aiAbortBtn.disabled = true;
      }
    }
  });

  function setExportButtonsDisabled(disabled: boolean): void {
    dom.exportXlsxBtn.disabled = disabled;
    dom.exportPngBtn.disabled = disabled;
    dom.exportHtmlBtn.disabled = disabled;
  }

  function buildExportPayload(): WorkbookExportPayload {
    const chartImages = exportAllChartsOffscreen(
      currentDashboard.charts,
      760,
      420,
      2,
    );
    return {
      table: currentTable,
      dashboard: currentDashboard,
      chartImages,
      insights: currentLocalInsights,
      aiSummaryText: currentAiSummary || undefined,
      exportedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      overrides: currentOverrides ?? undefined,
    };
  }

  async function runExport(format: 'xlsx' | 'png' | 'html'): Promise<void> {
    if (isExporting) {
      return;
    }
    isExporting = true;
    closeExportMenu();
    setExportButtonsDisabled(true);

    const prevStatus = dom.statusText.textContent ?? '';
    const baseName = sanitizeExportBaseName(currentTable.sourceName);

    try {
      dom.statusText.textContent = '正在离屏渲染 2x 高清图表…';
      // Yield one frame so the status pill updates before synchronous offscreen canvas renders
      await new Promise<void>((r) => window.setTimeout(r, 16));
      const payload = buildExportPayload();

      if (format === 'xlsx') {
        dom.statusText.textContent = '正在按需加载 ExcelJS 并写入真公式工作簿…';
        const { exportWorkbookToXlsx } = await import('../core/xlsx-io');
        const bytes = await exportWorkbookToXlsx(payload);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });
        const filename = `${baseName}_SheetSwarm成品.xlsx`;
        triggerBlobDownload(blob, filename);
        dom.statusText.textContent = `已导出 ${filename}`;
        showIngestBanner(
          dom,
          'info',
          '导出完成',
          `三页式成品工作簿「${filename}」已生成（含清洗明细 + 真 SUMIF 公式汇总 + ${payload.chartImages.length} 张 2x 高清图）。`,
        );
      } else if (format === 'png') {
        dom.statusText.textContent = '正在原生 Canvas 2D 合成高清长图…';
        const blob = await exportDashboardToLongPng(payload);
        const filename = `${baseName}_看板长图.png`;
        triggerBlobDownload(blob, filename);
        dom.statusText.textContent = `已导出 ${filename}`;
        showIngestBanner(
          dom,
          'info',
          '导出完成',
          `高清 Retina 2x 长图「${filename}」已生成下载。`,
        );
      } else {
        dom.statusText.textContent = '正在打包单文件离线 HTML 报告…';
        const html = buildOfflineHtmlSnapshot(payload);
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const filename = `${baseName}_离线报告.html`;
        triggerBlobDownload(blob, filename);
        dom.statusText.textContent = `已导出 ${filename}`;
        showIngestBanner(
          dom,
          'info',
          '导出完成',
          `离线单文件报告「${filename}」已生成（零外链，断网双击即可浏览）。`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导出失败，请稍后重试。';
      dom.statusText.textContent = prevStatus || '导出失败';
      showIngestBanner(dom, 'error', '导出失败', msg);
    } finally {
      isExporting = false;
      setExportButtonsDisabled(false);
    }
  }

  dom.exportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = !dom.exportWrap.classList.contains('is-open');
    dom.exportWrap.classList.toggle('is-open', opening);
    dom.exportBtn.setAttribute('aria-expanded', String(opening));
  });

  dom.exportXlsxBtn.addEventListener('click', () => {
    void runExport('xlsx');
  });
  dom.exportPngBtn.addEventListener('click', () => {
    void runExport('png');
  });
  dom.exportHtmlBtn.addEventListener('click', () => {
    void runExport('html');
  });

  // ---------------- Global Drag & Drop + Paste + Blur + Escape Listeners ----------------
  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) {
      return;
    }
    e.preventDefault();
    dragDepth += 1;
    dom.dropOverlay.classList.add('is-visible');
  };

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) {
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const onDragLeave = (e: DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) {
      return;
    }
    dragDepth = Math.max(dragDepth - 1, 0);
    if (dragDepth === 0) {
      dom.dropOverlay.classList.remove('is-visible');
    }
  };

  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer?.files?.length) {
      dragDepth = 0;
      dom.dropOverlay.classList.remove('is-visible');
      return;
    }
    e.preventDefault();
    dragDepth = 0;
    dom.dropOverlay.classList.remove('is-visible');
    const file = e.dataTransfer.files[0];
    if (file) {
      void ingestFile(file);
    }
  };

  const onWindowBlur = () => {
    dragDepth = 0;
    dom.dropOverlay.classList.remove('is-visible');
  };

  const onDocumentClick = (e: MouseEvent) => {
    const target = e.target as Node | null;
    if (target && !dom.exportWrap.contains(target)) {
      closeExportMenu();
    }
  };

  const onWindowKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeExportMenu();
      closeMappingDrawer();
      closeAiModal();
    }
  };

  const onPaste = (e: ClipboardEvent) => {
    if (isEditableElement(e.target) || isEditableElement(document.activeElement)) {
      return;
    }
    const text = e.clipboardData?.getData('text/plain');
    if (!text || !looksLikeTabularPaste(text)) {
      return;
    }
    e.preventDefault();
    void ingestPastedText(text);
  };

  window.addEventListener('dragenter', onDragEnter);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('paste', onPaste);
  window.addEventListener('keydown', onWindowKeyDown);
  document.addEventListener('click', onDocumentClick);

  // Initial mount: hydrate default ecommerce preset and launch Showcase playback
  loadPreset(currentPresetId, true);

  return {
    destroy: () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onWindowKeyDown);
      document.removeEventListener('click', onDocumentClick);
      if (activeAiAbort) {
        activeAiAbort.abort();
        activeAiAbort = null;
      }
      if (fxPulseTimer !== null) {
        window.clearTimeout(fxPulseTimer);
      }
      computeClient.destroy();
      swarm.destroy();
      chartManager.disposeAll();
      root.innerHTML = '';
    },
  };
}
