import {
  AI_ENDPOINT_PRESETS,
  buildLocalDeterministicInsights,
  buildSanitizedDigest,
  streamBusinessInsights,
} from '../core/ai-client';
import { buildOfflineHtmlSnapshot } from '../core/html-snapshot';
import {
  appendTables,
  computeSchemaOverlap,
  joinTables,
  planAutoFusion,
  suggestJoinCandidates,
} from '../core/multi-table';
import { getPresetBundle, listPresetBundles } from '../core/presets';
import { buildDashboardFromTable } from '../core/profiler';
import type {
  AiEndpointConfig,
  AutoFusionPlan,
  BatchFileInput,
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  DashboardAct,
  DashboardSpec,
  DataTable,
  FlagAnomalyEvent,
  IngestResult,
  InsightItem,
  JoinCandidate,
  MetricSummary,
  PresetId,
  ProfileOverrides,
  SwarmEvent,
  TableAppendResult,
  TableJoinResult,
  WorkbookExportPayload,
  WorkspaceTableItem,
} from '../core/types';
import { ChartManager, exportAllChartsOffscreen } from '../engines/charts';
import { exportDashboardToLongPng } from '../engines/png-exporter';
import {
  SwarmCanvasEngine,
  type SwarmSpeed,
  type SwarmStatus,
} from '../engines/swarm-canvas';
import { ComputeClient, isModuleLoadError } from '../worker/client';
import {
  columnLetter,
  createWorkspaceDom,
  formatCellDisplay,
  hideIngestBanner,
  populateCellContent,
  renderAnomalyPopover,
  renderBiGrid,
  renderFusionAppendChecklist,
  renderFusionJoinKeysAndCandidates,
  renderFusionJoinSelectors,
  renderFusionWorkspaceList,
  renderKpiStrip,
  renderLocalInsightsList,
  renderMappingDrawerOptions,
  renderSheetTable,
  setCustomPresetOption,
  showIngestBanner,
  updateFusionRibbonBadge,
  updateKpiCardLit,
  updateTogglePlayButton,
  type BannerAction,
  type WorkspaceDom,
} from './views';

type RunMode = 'showcase' | 'instant';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024; // 20MB per file
const MAX_BATCH_TOTAL_BYTES = 50 * 1024 * 1024; // 50MB per batch
const MAX_WORKSPACE_TABLES = 12;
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

  // M5 Multi-Table Workspace State
  const workspaceTables: WorkspaceTableItem[] = [];
  let activeWorkspaceTableId: string | null = null;
  let autoMergeOnImport = true;
  let autoMergedWorkspaceId: string | null = null;
  let workspaceSeq = 0;
  let fusionAppendSelection = new Set<string>();
  let fusionJoinLeftId = '';
  let fusionJoinRightId = '';
  let fusionJoinLeftKey = '';
  let fusionJoinRightKey = '';
  let fusionJoinCandidates: JoinCandidate[] = [];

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

  const filledCells = new Set<string>();
  let visibleSheetRowIndices: number[] = [];
  let activeWaveColumnKeys: string[] = [];
  let scheduledCleanKeys = new Set<string>();
  const cleanedCells = new Set<string>();
  const litMetrics = new Set<string>();
  const drawnCharts = new Set<string>();
  const progressiveRenderedCharts = new Set<string>();
  const announcedCharts = new Set<string>();
  const flaggedAnomalies = new Map<string, FlagAnomalyEvent>();
  const flaggedAnomalyList: FlagAnomalyEvent[] = [];
  let activeAnomaly: FlagAnomalyEvent | null = null;
  let fxPulseTimer: number | null = null;

  const swarm = new SwarmCanvasEngine({
    host: dom.overlayHost,
    resolveTargetRect: (event) => resolveTargetRect(event),
    resolveSecondaryRect: (event) => resolveSecondaryRect(event),
    resolveColumnWavePlan: () => resolveColumnWavePlan(),
    resolveCellRect: (rowIdx, colKey) => resolveCellRect(rowIdx, colKey),
    onCellReveal: (rowIdx, colKey) => onCellReveal(rowIdx, colKey),
    onChartProgress: (chartId, progress) => onChartProgress(chartId, progress),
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

  function scrollCellIntoSheetView(
    el: HTMLElement,
    verticalOnly = false,
  ): DOMRect {
    const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (verticalOnly) {
      const theadBottom = Math.max(
        wrapRect.top,
        dom.sheetThead.getBoundingClientRect().bottom,
      );
      if (rect.top < theadBottom) {
        dom.sheetScrollWrap.scrollTop -= theadBottom - rect.top + 4;
      } else if (rect.bottom > wrapRect.bottom) {
        dom.sheetScrollWrap.scrollTop += rect.bottom - wrapRect.bottom + 4;
      }
      return el.getBoundingClientRect();
    }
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
      if (window.innerWidth < 768) {
        const rowEl = dom.sheetTbody.querySelector<HTMLElement>(
          `tr[data-row-index="${event.rowIndex}"]`,
        );
        if (rowEl) {
          const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
          const rowCells = Array.from(
            rowEl.querySelectorAll<HTMLTableCellElement>('td[data-cell]'),
          );
          const visibleCell = rowCells.find((td) => {
            const r = td.getBoundingClientRect();
            return (
              r.width > 0 &&
              r.right > wrapRect.left + 42 &&
              r.left < wrapRect.right
            );
          });
          const targetCell = visibleCell ?? rowCells[0] ?? rowEl;
          return scrollCellIntoSheetView(targetCell, true);
        }
      }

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

    const measureColumnRect = (): {
      rect: DOMRect | null;
      firstVerticalCell: HTMLTableCellElement | null;
    } => {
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
      let firstVerticalCell: HTMLTableCellElement | null = null;

      for (const cell of cells) {
        const r = cell.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) {
          continue;
        }
        if (r.bottom <= visibleTop || r.top >= visibleBottom) {
          continue;
        }
        if (!firstVerticalCell) {
          firstVerticalCell = cell;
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
        return { rect: null, firstVerticalCell };
      }
      return {
        rect: new DOMRect(minLeft, minTop, maxRight - minLeft, maxBottom - minTop),
        firstVerticalCell,
      };
    };

    let measured = measureColumnRect();
    if (!measured.rect) {
      const firstCell = measured.firstVerticalCell ?? cells[0];
      if (firstCell) {
        firstCell.scrollIntoView({ block: 'nearest', inline: 'center' });
        measured = measureColumnRect();
      }
    }
    return measured.rect;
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

  function revealCellInTable(
    rowIdx: number,
    colKey: string,
    justFilled: boolean,
  ): void {
    const row = currentTable.rows[rowIdx];
    const col = columnMap.get(colKey);
    if (!row || !col) {
      return;
    }
    const key = `${rowIdx}:${colKey}`;
    const alreadyFilled = filledCells.has(key);
    filledCells.add(key);

    if (alreadyFilled && !justFilled) {
      return;
    }

    const td = queryCellElement(key);
    if (!td) {
      return;
    }
    const audit = auditMap.get(key);
    const isPendingClean =
      audit !== undefined && scheduledCleanKeys.has(key);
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
      justFilled && !alreadyFilled,
    );
  }

  function revealRowInTable(rowIdx: number, justFilled: boolean): void {
    const row = currentTable.rows[rowIdx];
    if (!row) {
      return;
    }
    for (const col of currentTable.columns) {
      const key = `${rowIdx}:${col.key}`;
      if (!filledCells.has(key)) {
        revealCellInTable(rowIdx, col.key, justFilled);
      }
    }
  }

  function ensureAllCellsFilled(): void {
    for (const rIdx of visibleSheetRowIndices) {
      for (const col of currentTable.columns) {
        const key = `${rIdx}:${col.key}`;
        if (!filledCells.has(key)) {
          revealCellInTable(rIdx, col.key, false);
        }
      }
    }
  }

  function resolveColumnWavePlan(): {
    columnKeys: string[];
    rowIndices: number[];
  } | null {
    if (currentTable.columns.length === 0 || currentTable.rows.length === 0) {
      return null;
    }

    const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
    const theadBottom = Math.max(
      wrapRect.top,
      dom.sheetThead.getBoundingClientRect().bottom,
    );
    const availH = Math.max(0, wrapRect.bottom - theadBottom);
    const fitRows = Math.max(4, Math.min(12, Math.floor(availH / 32)));
    const maxRows = Math.min(currentTable.rows.length, fitRows);
    const visibleSet = new Set(visibleSheetRowIndices);
    const rowIndices: number[] = [];
    for (let i = 0; i < maxRows; i++) {
      if (visibleSet.has(i)) {
        rowIndices.push(i);
      }
    }
    if (rowIndices.length === 0) {
      return null;
    }

    let columnKeys: string[];
    if (window.innerWidth < 768) {
      const colHeads = Array.from(
        dom.sheetThead.querySelectorAll<HTMLElement>(
          'th.col-letter-head[data-col-key]',
        ),
      );
      const visibleCols: string[] = [];
      for (const th of colHeads) {
        const r = th.getBoundingClientRect();
        const key = th.getAttribute('data-col-key');
        if (
          key &&
          r.width > 0 &&
          r.right > wrapRect.left + 42 &&
          r.left < wrapRect.right - 4
        ) {
          visibleCols.push(key);
          if (visibleCols.length >= 3) {
            break;
          }
        }
      }
      columnKeys =
        visibleCols.length > 0
          ? visibleCols
          : currentTable.columns
              .slice(0, Math.min(currentTable.columns.length, 3))
              .map((c) => c.key);
    } else {
      columnKeys = currentTable.columns
        .slice(0, Math.min(currentTable.columns.length, 7))
        .map((c) => c.key);
    }

    activeWaveColumnKeys = columnKeys;
    return { columnKeys, rowIndices };
  }

  function resolveCellRect(rowIdx: number, colKey: string): DOMRect | null {
    const td = queryCellElement(`${rowIdx}:${colKey}`);
    if (!td) {
      return null;
    }
    const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
    const theadBottom = Math.max(
      wrapRect.top,
      dom.sheetThead.getBoundingClientRect().bottom,
    );
    const rect = td.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    if (rect.bottom <= theadBottom || rect.top >= wrapRect.bottom) {
      return null;
    }
    return rect;
  }

  function onCellReveal(rowIdx: number, colKey: string): void {
    revealCellInTable(rowIdx, colKey, true);
    // When the last active wave column finishes this row, silently fill any non-wave columns
    // (e.g. offscreen columns on mobile or columns > 7 on desktop) so horizontal scroll shows zero blanks
    if (
      activeWaveColumnKeys.length > 0 &&
      colKey === activeWaveColumnKeys[activeWaveColumnKeys.length - 1]
    ) {
      const waveSet = new Set(activeWaveColumnKeys);
      for (const col of currentTable.columns) {
        if (!waveSet.has(col.key) && !filledCells.has(`${rowIdx}:${col.key}`)) {
          revealCellInTable(rowIdx, col.key, false);
        }
      }
    }
  }

  function onChartProgress(
    chartId: string,
    progress: number,
  ): Array<{ x: number; y: number }> | null {
    const spec = chartSpecMap.get(chartId);
    const ref = chartRefs.get(chartId);
    if (!spec || !ref) {
      return null;
    }
    ref.card.classList.remove('is-pending');
    ref.card.classList.add('is-drawn');

    const chartAct = spec.act ?? 2;
    if (chartAct !== currentAct) {
      return null;
    }

    if (!announcedCharts.has(chartId)) {
      announcedCharts.add(chartId);
      if (runMode === 'showcase' && !swarm.isReducedMotion()) {
        pulseFxBar(
          `ACT${chartAct}`,
          `=CHART.${spec.kind.toUpperCase()}("${spec.title}")`,
        );
      }
    }

    const localPts = chartManager.renderChartProgressive(
      ref.canvasBox,
      spec,
      progress,
    );
    if (progress >= 1) {
      progressiveRenderedCharts.add(chartId);
      drawnCharts.add(chartId);
      return [];
    }

    if (localPts.length === 0) {
      return [];
    }

    const boxRect = ref.canvasBox.getBoundingClientRect();
    const hostRect = dom.overlayHost.getBoundingClientRect();
    const offsetX = boxRect.left - hostRect.left;
    const offsetY = boxRect.top - hostRect.top;
    return localPts.map((pt) => ({
      x: offsetX + pt.x,
      y: offsetY + pt.y,
    }));
  }

  function applySwarmEvent(event: SwarmEvent): void {
    switch (event.type) {
      case 'FILL_CELL': {
        if (event.revealAllRemaining) {
          for (const rIdx of visibleSheetRowIndices) {
            revealRowInTable(rIdx, true);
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
        filledCells.add(key);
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
        filledCells.add(key);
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
            if (!announcedCharts.has(event.chartId)) {
              announcedCharts.add(event.chartId);
              pulseFxBar(
                `ACT${chartAct}`,
                `=CHART.${spec.kind.toUpperCase()}("${spec.title}")`,
              );
            }
            if (
              chartAct === currentAct &&
              !progressiveRenderedCharts.has(event.chartId)
            ) {
              chartManager.renderChart(ref.canvasBox, spec, false);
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
      ensureAllCellsFilled();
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
    chartManager.resetProgressiveState();
    filledCells.clear();
    activeWaveColumnKeys = [];
    cleanedCells.clear();
    litMetrics.clear();
    drawnCharts.clear();
    progressiveRenderedCharts.clear();
    announcedCharts.clear();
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
    scheduledCleanKeys = new Set<string>();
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

    renderKpiStrip(dom.kpiStrip, dashboard.metrics, litMetrics);
    const renderSummary = renderSheetTable(
      dom.sheetThead,
      dom.sheetTbody,
      table,
      cleanedCells,
      flaggedAnomalies,
      highlightRowIndices,
      scheduledCleanKeys,
      useProgressiveFill ? filledCells : undefined,
    );
    visibleSheetRowIndices = renderSummary.visibleRowIndices;
    if (!useProgressiveFill) {
      for (const rIdx of visibleSheetRowIndices) {
        for (const col of table.columns) {
          filledCells.add(`${rIdx}:${col.key}`);
        }
      }
    }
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
        ensureAllCellsFilled();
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

  function showStaleVersionBanner(): void {
    showIngestBanner(
      dom,
      'error',
      '版本缓存已过期',
      '检测到应用已发布新版本，当前页面缓存已过期，请刷新页面后重新导入 .xlsx 文件',
      {
        label: '立即刷新页面',
        onClick: () => window.location.reload(),
      },
    );
  }

  function nextWorkspaceId(): string {
    workspaceSeq += 1;
    return `ws_${workspaceSeq}`;
  }

  function uniqueWorkspaceName(baseName: string, excludeId?: string): string {
    const cleanBase = baseName.trim() || '数据表';
    const existing = new Set(
      workspaceTables.filter((t) => t.id !== excludeId).map((t) => t.name),
    );
    if (!existing.has(cleanBase)) {
      return cleanBase;
    }
    let idx = 2;
    while (existing.has(`${cleanBase}_${idx}`)) {
      idx += 1;
    }
    return `${cleanBase}_${idx}`;
  }

  function addWorkspaceItem(
    item: Omit<WorkspaceTableItem, 'id' | 'name'> & { name: string },
    evictOldestIfFull = false,
  ): WorkspaceTableItem | null {
    if (workspaceTables.length >= MAX_WORKSPACE_TABLES) {
      if (!evictOldestIfFull) {
        return null;
      }
      const evicted = workspaceTables.shift();
      if (evicted && evicted.id === autoMergedWorkspaceId) {
        autoMergedWorkspaceId = null;
      }
    }
    const created: WorkspaceTableItem = {
      ...item,
      id: nextWorkspaceId(),
      name: uniqueWorkspaceName(item.name),
    };
    workspaceTables.push(created);
    return created;
  }

  function upsertAutoMergedWorkspaceItem(
    item: Omit<WorkspaceTableItem, 'id' | 'name'> & { name: string },
  ): WorkspaceTableItem | null {
    const existing = autoMergedWorkspaceId
      ? workspaceTables.find((t) => t.id === autoMergedWorkspaceId)
      : undefined;
    if (existing) {
      const resolvedName = uniqueWorkspaceName(item.name, existing.id);
      existing.name = resolvedName;
      existing.sourceFile = resolvedName;
      existing.sheetName = undefined;
      existing.table = { ...item.table, sourceName: resolvedName };
      existing.warnings = item.warnings;
      existing.detectedEncoding = item.detectedEncoding;
      existing.skippedHeaderRows = item.skippedHeaderRows;
      existing.kind = item.kind;
      return existing;
    }

    const created = addWorkspaceItem(item, true);
    if (!created) {
      return null;
    }
    created.table = { ...created.table, sourceName: created.name };
    autoMergedWorkspaceId = created.id;
    return created;
  }

  type ExecutedAutoFusion =
    | {
        strategy: 'append';
        item: WorkspaceTableItem;
        dashboard: DashboardSpec;
        appendRes: TableAppendResult;
      }
    | {
        strategy: 'join';
        item: WorkspaceTableItem;
        dashboard: DashboardSpec;
        joinRes: TableJoinResult;
        candidate: JoinCandidate;
      };

  function executeAutoFusionPlan(
    importedItems: WorkspaceTableItem[],
    plan: AutoFusionPlan,
  ): ExecutedAutoFusion | null {
    if (plan.strategy === 'append') {
      const appendRes = appendTables(importedItems, {
        addSourceColumn: true,
        mergedName: `多表联合分析_${importedItems.length}表`,
      });
      const item = upsertAutoMergedWorkspaceItem({
        name: appendRes.table.sourceName,
        sourceFile: appendRes.table.sourceName,
        table: appendRes.table,
        warnings: appendRes.warnings,
        skippedHeaderRows: 0,
        kind: 'appended',
      });
      if (!item) {
        return null;
      }
      const dashboard = buildDashboardFromTable(item.table);
      return { strategy: 'append', item, dashboard, appendRes };
    }

    if (plan.strategy === 'join') {
      const leftItem = importedItems.find((t) => t.id === plan.leftId);
      const rightItem = importedItems.find((t) => t.id === plan.rightId);
      if (!leftItem || !rightItem || leftItem.id === rightItem.id) {
        return null;
      }
      const joinRes = joinTables(leftItem.table, rightItem.table, {
        leftKey: plan.candidate.leftKey,
        rightKey: plan.candidate.rightKey,
      });
      const item = upsertAutoMergedWorkspaceItem({
        name: joinRes.table.sourceName,
        sourceFile: joinRes.table.sourceName,
        table: joinRes.table,
        warnings: joinRes.warnings,
        skippedHeaderRows: 0,
        kind: 'joined',
      });
      if (!item) {
        return null;
      }
      fusionJoinLeftId = leftItem.id;
      fusionJoinRightId = rightItem.id;
      fusionJoinLeftKey = plan.candidate.leftKey;
      fusionJoinRightKey = plan.candidate.rightKey;
      const dashboard = buildDashboardFromTable(item.table);
      return {
        strategy: 'join',
        item,
        dashboard,
        joinRes,
        candidate: plan.candidate,
      };
    }

    return null;
  }

  function getWorkspaceMetaLabel(item: WorkspaceTableItem, dashboard: DashboardSpec): string {
    const metaBits: string[] = [];
    if (item.kind === 'appended') {
      metaBits.push('纵向合并表');
    } else if (item.kind === 'joined') {
      metaBits.push('跨表关联宽表');
    }
    if (item.detectedEncoding === 'gb18030') {
      metaBits.push('GB18030');
    }
    if (dashboard.degradedTwoColumnMode) {
      metaBits.push('2列自适应模式');
    }
    metaBits.push(computeClient.isUsingWorker() ? '后台 Worker 计算' : '本地异步计算');
    return metaBits.join(' · ');
  }

  function activateWorkspaceItem(
    item: WorkspaceTableItem,
    precomputedDashboard?: DashboardSpec,
    bannerOptions?: { showDefault?: boolean; action?: BannerAction },
  ): void {
    activeWorkspaceTableId = item.id;
    isCustomDataset = true;
    currentOverrides = null;
    resetAiSummaryState();

    const dashboard = precomputedDashboard ?? buildDashboardFromTable(item.table);
    setCustomPresetOption(dom.presetSelect, item.name);
    hydrateDataset(item.table, dashboard, getWorkspaceMetaLabel(item, dashboard), true);
    syncFusionUi(false);

    if (bannerOptions?.showDefault !== false) {
      const parts: string[] = [];
      if (item.detectedEncoding === 'gb18030') {
        parts.push('编码：GB18030 自动转码');
      } else if (item.detectedEncoding === 'utf-8') {
        parts.push('编码：UTF-8');
      }
      if (item.skippedHeaderRows > 0) {
        parts.push(`已跳过顶部 ${item.skippedHeaderRows} 行表头说明`);
      }
      const cleanCount = item.table.auditLogs.filter(
        (l) => l.rule !== 'header_skip',
      ).length;
      if (cleanCount > 0) {
        parts.push(`清洗校准 ${cleanCount} 处脏单元格`);
      }
      if (dashboard.degradedTwoColumnMode) {
        parts.push('已启用 2 列极简看板优雅降级');
      }
      for (const w of item.warnings) {
        if (w.code === 'SUMMARY_ROW_STRIPPED' || w.code === 'XLSX_SHEET_SELECTED') {
          parts.push(w.message);
        }
      }

      const tone =
        dashboard.degradedTwoColumnMode || item.skippedHeaderRows > 0
          ? 'warn'
          : 'info';
      const badge = dashboard.degradedTwoColumnMode
        ? '2 列降级适配'
        : item.detectedEncoding === 'gb18030'
          ? 'GB18030 转码'
          : '导入成功';
      const detailText =
        parts.length > 0
          ? `已解析「${item.name}」（${item.table.rows.length} 行 × ${item.table.columns.length} 列）· ${parts.join('；')}`
          : `已解析「${item.name}」（${item.table.rows.length} 行 × ${item.table.columns.length} 列），100% 本地确定性计算完成。`;
      showIngestBanner(dom, tone, badge, detailText, bannerOptions?.action);
    }
  }

  function refreshJoinCandidatesAndKeys(recomputeKeys: boolean): void {
    const leftItem = workspaceTables.find((t) => t.id === fusionJoinLeftId);
    const rightItem = workspaceTables.find((t) => t.id === fusionJoinRightId);

    if (!leftItem || !rightItem || leftItem.id === rightItem.id) {
      fusionJoinCandidates = [];
      fusionJoinLeftKey = '';
      fusionJoinRightKey = '';
      renderFusionJoinKeysAndCandidates(
        dom,
        leftItem,
        rightItem,
        [],
        '',
        '',
        () => {},
      );
      return;
    }

    fusionJoinCandidates = suggestJoinCandidates(leftItem.table, rightItem.table);

    const leftHasKey = leftItem.table.columns.some(
      (c) => c.key === fusionJoinLeftKey,
    );
    const rightHasKey = rightItem.table.columns.some(
      (c) => c.key === fusionJoinRightKey,
    );

    if (recomputeKeys || !leftHasKey || !rightHasKey) {
      if (fusionJoinCandidates.length > 0) {
        fusionJoinLeftKey = fusionJoinCandidates[0].leftKey;
        fusionJoinRightKey = fusionJoinCandidates[0].rightKey;
      } else {
        fusionJoinLeftKey = leftItem.table.columns[0]?.key ?? '';
        fusionJoinRightKey = rightItem.table.columns[0]?.key ?? '';
      }
    }

    renderFusionJoinKeysAndCandidates(
      dom,
      leftItem,
      rightItem,
      fusionJoinCandidates,
      fusionJoinLeftKey,
      fusionJoinRightKey,
      (cand) => {
        fusionJoinLeftKey = cand.leftKey;
        fusionJoinRightKey = cand.rightKey;
        refreshJoinCandidatesAndKeys(false);
      },
    );
  }

  function syncFusionUi(refreshDefaults = false): void {
    if (
      autoMergedWorkspaceId !== null &&
      !workspaceTables.some((t) => t.id === autoMergedWorkspaceId)
    ) {
      autoMergedWorkspaceId = null;
    }

    updateFusionRibbonBadge(dom, workspaceTables.length, MAX_WORKSPACE_TABLES);

    renderFusionWorkspaceList(
      dom.fusionTableList,
      workspaceTables,
      activeWorkspaceTableId,
      (id) => {
        const target = workspaceTables.find((t) => t.id === id);
        if (!target) {
          return;
        }
        closeFusionModal();
        activateWorkspaceItem(target, undefined, { showDefault: true });
      },
      (id) => {
        const idx = workspaceTables.findIndex((t) => t.id === id);
        if (idx === -1) {
          return;
        }
        const removed = workspaceTables[idx];
        workspaceTables.splice(idx, 1);
        fusionAppendSelection.delete(id);

        if (autoMergedWorkspaceId === id) {
          autoMergedWorkspaceId = null;
        } else if (
          removed.kind === 'imported' &&
          autoMergedWorkspaceId !== null
        ) {
          const removeStaleAutoMerged = () => {
            const mergedIdx = workspaceTables.findIndex(
              (t) => t.id === autoMergedWorkspaceId,
            );
            if (mergedIdx !== -1) {
              const removedMergedId = workspaceTables[mergedIdx].id;
              workspaceTables.splice(mergedIdx, 1);
              fusionAppendSelection.delete(removedMergedId);
              if (activeWorkspaceTableId === removedMergedId) {
                activeWorkspaceTableId = null;
              }
            }
            autoMergedWorkspaceId = null;
          };

          const remainingImported = workspaceTables.filter(
            (t) => t.kind === 'imported',
          );
          if (remainingImported.length < 2) {
            removeStaleAutoMerged();
          } else if (autoMergeOnImport) {
            try {
              const rePlan = planAutoFusion(remainingImported);
              const recomputed = executeAutoFusionPlan(remainingImported, rePlan);
              if (!recomputed) {
                removeStaleAutoMerged();
              } else if (activeWorkspaceTableId === recomputed.item.id) {
                activateWorkspaceItem(recomputed.item, recomputed.dashboard, {
                  showDefault: false,
                });
              }
            } catch {
              removeStaleAutoMerged();
            }
          } else {
            autoMergedWorkspaceId = null;
          }
        }

        const activeStillExists =
          activeWorkspaceTableId !== null &&
          workspaceTables.some((t) => t.id === activeWorkspaceTableId);
        if (activeWorkspaceTableId === id || !activeStillExists) {
          if (workspaceTables.length > 0) {
            activateWorkspaceItem(workspaceTables[0], undefined, {
              showDefault: true,
            });
          } else {
            activeWorkspaceTableId = null;
            loadPreset(currentPresetId, true);
          }
        }
        syncFusionUi(true);
      },
    );

    const validIds = new Set(workspaceTables.map((t) => t.id));
    for (const id of Array.from(fusionAppendSelection)) {
      if (!validIds.has(id)) {
        fusionAppendSelection.delete(id);
      }
    }

    if (refreshDefaults) {
      fusionAppendSelection = new Set<string>();
      const importedItems = workspaceTables.filter((t) => t.kind === 'imported');
      const pool = importedItems.length >= 2 ? importedItems : workspaceTables;
      for (const item of pool) {
        fusionAppendSelection.add(item.id);
      }
    }

    const refreshAppendChecklist = () => {
      renderFusionAppendChecklist(
        dom,
        workspaceTables,
        fusionAppendSelection,
        (id, checked) => {
          if (checked) {
            fusionAppendSelection.add(id);
          } else {
            fusionAppendSelection.delete(id);
          }
          refreshAppendChecklist();
        },
      );
    };
    refreshAppendChecklist();

    const prevLeft = fusionJoinLeftId;
    const prevRight = fusionJoinRightId;
    if (!validIds.has(fusionJoinLeftId)) {
      fusionJoinLeftId = workspaceTables[0]?.id ?? '';
    }
    if (!validIds.has(fusionJoinRightId) || fusionJoinRightId === fusionJoinLeftId) {
      fusionJoinRightId =
        workspaceTables.find((t) => t.id !== fusionJoinLeftId)?.id ??
        workspaceTables[0]?.id ??
        '';
    }

    renderFusionJoinSelectors(
      dom,
      workspaceTables,
      fusionJoinLeftId,
      fusionJoinRightId,
    );
    refreshJoinCandidatesAndKeys(
      refreshDefaults || prevLeft !== fusionJoinLeftId || prevRight !== fusionJoinRightId,
    );
  }

  function runAppendOperation(
    selectedIds: string[],
    mergedName?: string,
    addSourceColumn = true,
  ): void {
    const idSet = new Set(selectedIds);
    const selectedItems = workspaceTables.filter((t) => idSet.has(t.id));
    if (selectedItems.length < 2) {
      showIngestBanner(
        dom,
        'warn',
        '表数量不足',
        '请至少选择 2 张表后再执行纵向合并。',
      );
      return;
    }

    try {
      const appendRes = appendTables(selectedItems, {
        mergedName,
        addSourceColumn,
      });
      const created = addWorkspaceItem(
        {
          name: appendRes.table.sourceName,
          sourceFile: appendRes.table.sourceName,
          table: appendRes.table,
          warnings: appendRes.warnings,
          skippedHeaderRows: 0,
          kind: 'appended',
        },
        true,
      );
      if (!created) {
        return;
      }
      created.table = { ...created.table, sourceName: created.name };
      const dashboard = buildDashboardFromTable(created.table);

      closeFusionModal();
      activateWorkspaceItem(created, dashboard, { showDefault: false });

      const warnText = appendRes.warnings.map((w) => w.message).join('；');
      showIngestBanner(
        dom,
        appendRes.warnings.length > 0 ? 'warn' : 'info',
        '纵向合并完成',
        `已将 ${appendRes.sourceCount} 张表纵向合并为「${created.name}」（共 ${appendRes.totalRows.toLocaleString('en-US')} 行 × ${created.table.columns.length} 列）${warnText ? ` · ${warnText}` : ''}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '纵向合并失败，请检查表结构。';
      showIngestBanner(dom, 'error', '合并失败', msg);
    }
  }

  function runJoinOperation(): void {
    const leftItem = workspaceTables.find((t) => t.id === fusionJoinLeftId);
    const rightItem = workspaceTables.find((t) => t.id === fusionJoinRightId);
    if (!leftItem || !rightItem || leftItem.id === rightItem.id) {
      showIngestBanner(dom, 'warn', '无法关联', '请选择两张不同的左表与右表。');
      return;
    }

    try {
      const leftKey = dom.fusionJoinLeftKeySelect.value || fusionJoinLeftKey;
      const rightKey = dom.fusionJoinRightKeySelect.value || fusionJoinRightKey;
      const customName = dom.fusionJoinNameInput.value.trim() || undefined;

      const joinRes = joinTables(leftItem.table, rightItem.table, {
        leftKey,
        rightKey,
        mergedName: customName,
      });
      const created = addWorkspaceItem(
        {
          name: joinRes.table.sourceName,
          sourceFile: joinRes.table.sourceName,
          table: joinRes.table,
          warnings: joinRes.warnings,
          skippedHeaderRows: 0,
          kind: 'joined',
        },
        true,
      );
      if (!created) {
        return;
      }
      created.table = { ...created.table, sourceName: created.name };
      const dashboard = buildDashboardFromTable(created.table);

      closeFusionModal();
      activateWorkspaceItem(created, dashboard, { showDefault: false });

      const matchPct = (joinRes.stats.matchRate * 100).toFixed(1);
      const warnText = joinRes.warnings.map((w) => w.message).join('；');
      showIngestBanner(
        dom,
        joinRes.warnings.length > 0 ? 'warn' : 'info',
        '跨表关联完成',
        `Left Join 已生成「${created.name}」（保留左表 ${joinRes.stats.leftRows.toLocaleString('en-US')} 行，命中 ${joinRes.stats.matchedRows.toLocaleString('en-US')} 行 / ${matchPct}%）${warnText ? ` · ${warnText}` : ''}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '跨表关联失败，请检查关联键。';
      showIngestBanner(dom, 'error', '关联失败', msg);
    }
  }

  function loadPreset(presetId: PresetId, startImmediately = true): void {
    currentPresetId = presetId;
    activeWorkspaceTableId = null;
    isCustomDataset = false;
    currentOverrides = null;
    resetAiSummaryState();
    setCustomPresetOption(dom.presetSelect, null);
    dom.presetSelect.value = presetId;
    hideIngestBanner(dom);

    const preset = getPresetBundle(presetId);
    hydrateDataset(preset.table, preset.dashboard, '内置确定性预设', startImmediately);
    syncFusionUi(false);
  }

  function presentIngestResult(result: IngestResult): void {
    const added = addWorkspaceItem(
      {
        name: result.table.sourceName,
        sourceFile: result.table.sourceName,
        table: result.table,
        warnings: result.warnings,
        detectedEncoding: result.detectedEncoding,
        skippedHeaderRows: result.skippedHeaderRows,
        kind: 'imported',
      },
      true,
    );
    if (!added) {
      return;
    }
    added.table = { ...added.table, sourceName: added.name };
    const action: BannerAction | undefined =
      workspaceTables.length >= 2
        ? {
            label: '打开多表融合中心',
            onClick: () => openFusionModal('append'),
          }
        : undefined;
    activateWorkspaceItem(added, result.dashboard, {
      showDefault: true,
      action,
    });
  }

  async function ingestFiles(fileList: FileList | File[]): Promise<void> {
    const files = Array.from(fileList);
    if (files.length === 0) {
      return;
    }

    let totalBytes = 0;
    for (const f of files) {
      totalBytes += f.size;
    }
    if (totalBytes > MAX_BATCH_TOTAL_BYTES) {
      const mb = (totalBytes / (1024 * 1024)).toFixed(1);
      showIngestBanner(
        dom,
        'error',
        '批量文件超限',
        `本次所选文件总计 ${mb} MB，超出 50 MB 单次导入上限，请分批选择。`,
      );
      return;
    }

    const batchItems: BatchFileInput[] = [];
    const preErrors: string[] = [];

    for (const file of files) {
      if (file.size > MAX_IMPORT_BYTES) {
        const mb = (file.size / (1024 * 1024)).toFixed(1);
        preErrors.push(`「${file.name}」(${mb} MB) 超出 20 MB 单文件上限`);
        continue;
      }
      const ext = getFileExtension(file.name);
      const isText = SUPPORTED_TEXT_EXTS.has(ext);
      const isXlsx = SUPPORTED_XLSX_EXTS.has(ext);
      if (!isText && !isXlsx) {
        preErrors.push(`「${file.name}」(.${ext || '未知'}) 格式不支持`);
        continue;
      }
      const buffer = await file.arrayBuffer();
      batchItems.push({
        sourceName: file.name,
        kind: isXlsx ? 'xlsx-bytes' : 'csv-bytes',
        buffer,
      });
    }

    if (batchItems.length === 0) {
      showIngestBanner(
        dom,
        'error',
        '导入跳过',
        preErrors.join('；') || '未检测到有效的 .csv / .tsv / .txt / .xlsx 文件。',
      );
      return;
    }

    dom.statusText.textContent =
      batchItems.length === 1
        ? `正在后台解析 ${batchItems[0].sourceName}…`
        : `正在后台批量解析 ${batchItems.length} 个文件…`;
    dom.fxCellRef.textContent = 'LOAD';
    dom.fxFormula.textContent =
      batchItems.length === 1
        ? `=SWARM.IMPORT("${batchItems[0].sourceName}")`
        : `=SWARM.BATCH_IMPORT(${batchItems.length} files)`;

    try {
      const batchResult = await computeClient.parseBatchInputs(batchItems);
      if (!batchResult) {
        return; // Discarded stale concurrent batch request
      }

      const hasModuleLoadFailure = batchResult.failedFiles.some((f) =>
        isModuleLoadError(f.error),
      );
      const failNotes = [
        ...preErrors,
        ...batchResult.failedFiles.map((f) => `「${f.sourceName}」：${f.error}`),
      ];

      if (batchResult.sheets.length === 0) {
        if (hasModuleLoadFailure) {
          showStaleVersionBanner();
          dom.statusText.textContent = '页面缓存已过期 · 请刷新页面后重试';
        } else {
          showIngestBanner(
            dom,
            'error',
            '批量解析失败',
            failNotes.join('；') || '所有文件均未解析出有效数据行，请检查格式。',
          );
          dom.statusText.textContent = '导入解析失败 · 已保留当前看板';
        }
        setInstantReadyFormula();
        return;
      }

      const newlyAdded: WorkspaceTableItem[] = [];
      let overflowDropped = 0;

      for (const sheet of batchResult.sheets) {
        const displayName = sheet.sheetName
          ? `${sheet.sourceFile.replace(/\.xlsx$/i, '')} · ${sheet.sheetName}`
          : sheet.sourceFile;
        const created = addWorkspaceItem(
          {
            name: displayName,
            sourceFile: sheet.sourceFile,
            sheetName: sheet.sheetName,
            table: sheet.table,
            warnings: sheet.warnings,
            detectedEncoding: sheet.detectedEncoding,
            skippedHeaderRows: sheet.skippedHeaderRows,
            kind: 'imported',
          },
          false,
        );
        if (!created) {
          overflowDropped += 1;
          continue;
        }
        created.table = { ...created.table, sourceName: created.name };
        newlyAdded.push(created);
      }

      if (overflowDropped > 0) {
        failNotes.push(
          `工作区上限为 ${MAX_WORKSPACE_TABLES} 张表，已略过超出部分（${overflowDropped} 张），可清空旧表后继续导入`,
        );
      }

      if (newlyAdded.length === 0) {
        showIngestBanner(
          dom,
          'warn',
          '工作区已满',
          `多表工作区已达 ${MAX_WORKSPACE_TABLES} 张上限，请先在「多表融合」中删除部分旧表后再导入。`,
          { label: '管理工作区', onClick: () => openFusionModal('append') },
        );
        setInstantReadyFormula();
        return;
      }

      const fusionOpen = dom.fusionModal.classList.contains('is-open');
      if (fusionOpen) {
        syncFusionUi(true);
        const totalRows = newlyAdded.reduce(
          (acc, it) => acc + it.table.rows.length,
          0,
        );
        dom.statusText.textContent =
          failNotes.length > 0
            ? `已追加 ${newlyAdded.length} 张表至工作区（共 ${workspaceTables.length} 张），部分跳过`
            : `已追加 ${newlyAdded.length} 张表至工作区（+${totalRows.toLocaleString('en-US')} 行 · 共 ${workspaceTables.length} 张）`;
        setInstantReadyFormula();
        if (hasModuleLoadFailure) {
          showStaleVersionBanner();
        } else if (failNotes.length > 0) {
          showIngestBanner(
            dom,
            'warn',
            `已追加 ${newlyAdded.length} 张表`,
            `已载入多表工作区，部分跳过：${failNotes.join('；')}`,
          );
        }
        return;
      }

      const primaryItem = newlyAdded[0];
      const primarySheet = batchResult.sheets[0];
      const primaryDashboard =
        primaryItem.name === primarySheet.table.sourceName
          ? primarySheet.dashboard
          : buildDashboardFromTable(primaryItem.table);

      const importedItems = workspaceTables.filter((t) => t.kind === 'imported');
      if (autoMergeOnImport && importedItems.length >= 2) {
        const plan = planAutoFusion(importedItems);
        let autoExecuted: ExecutedAutoFusion | null = null;
        if (plan.strategy === 'append' || plan.strategy === 'join') {
          try {
            autoExecuted = executeAutoFusionPlan(importedItems, plan);
          } catch {
            autoExecuted = null;
          }
        }

        if (autoExecuted) {
          activateWorkspaceItem(autoExecuted.item, autoExecuted.dashboard, {
            showDefault: false,
          });
          if (hasModuleLoadFailure) {
            showStaleVersionBanner();
          } else if (autoExecuted.strategy === 'append') {
            const extraNotes = [
              ...autoExecuted.appendRes.warnings.map((w) => w.message),
              ...failNotes,
            ];
            const msg = `已自动合并 ${autoExecuted.appendRes.sourceCount} 张表共 ${autoExecuted.appendRes.totalRows.toLocaleString('en-US')} 行联合分析（已保留全部原表）${extraNotes.length > 0 ? ` · ${extraNotes.join('；')}` : ''}`;
            showIngestBanner(
              dom,
              extraNotes.length > 0 ? 'warn' : 'info',
              '自动联合分析',
              msg,
              {
                label: '切换单表 / 调整融合',
                onClick: () => openFusionModal('append'),
              },
            );
          } else {
            const matchPct = (autoExecuted.joinRes.stats.matchRate * 100).toFixed(1);
            const extraNotes = [
              ...autoExecuted.joinRes.warnings.map((w) => w.message),
              ...failNotes,
            ];
            const msg = `已自动按「${autoExecuted.candidate.leftLabel} ↔ ${autoExecuted.candidate.rightLabel}」关联分析（左表 ${autoExecuted.joinRes.stats.leftRows.toLocaleString('en-US')} 行，关联命中率 ${matchPct}%，已保留全部原表）${extraNotes.length > 0 ? ` · ${extraNotes.join('；')}` : ''}`;
            showIngestBanner(
              dom,
              extraNotes.length > 0 ? 'warn' : 'info',
              '自动跨表关联',
              msg,
              {
                label: '调整关联键 / 切换单表',
                onClick: () => openFusionModal('join'),
              },
            );
          }
          return;
        }

        activateWorkspaceItem(primaryItem, primaryDashboard, {
          showDefault: false,
        });
        if (hasModuleLoadFailure) {
          showStaleVersionBanner();
        } else {
          const reason =
            plan.strategy === 'none'
              ? plan.reason
              : '自动融合未就绪，请在融合中心手动调整';
          const msgParts = [
            `已载入「${primaryItem.name}」（工作区共 ${importedItems.length} 张原表）`,
            reason,
          ];
          if (failNotes.length > 0) {
            msgParts.push(`部分跳过：${failNotes.join('；')}`);
          }
          showIngestBanner(
            dom,
            failNotes.length > 0 ? 'warn' : 'info',
            newlyAdded.length > 1 ? `已载入 ${newlyAdded.length} 张表` : '导入完成',
            msgParts.join(' · '),
            {
              label: '各表结构不同，点此手动关联',
              onClick: () => openFusionModal('join'),
            },
          );
        }
        return;
      }

      // Determine smart banner action (single table or auto-merge disabled)
      let bannerAction: BannerAction | undefined;
      let isHighOverlapAppend = false;
      if (newlyAdded.length >= 2) {
        const overlap = computeSchemaOverlap(newlyAdded.map((i) => i.table));
        if (overlap >= 0.6) {
          isHighOverlapAppend = true;
          const idsToMerge = newlyAdded.map((i) => i.id);
          bannerAction = {
            label: `一键纵向合并这 ${newlyAdded.length} 张表`,
            onClick: () => runAppendOperation(idsToMerge),
          };
        } else {
          bannerAction = {
            label: '打开多表融合（关联/合并）',
            onClick: () => openFusionModal('join'),
          };
        }
      } else if (workspaceTables.length >= 2) {
        bannerAction = {
          label: '去多表融合中心',
          onClick: () => openFusionModal('append'),
        };
      }

      activateWorkspaceItem(primaryItem, primaryDashboard, {
        showDefault:
          newlyAdded.length === 1 && failNotes.length === 0 && !hasModuleLoadFailure,
        action: bannerAction,
      });

      if (hasModuleLoadFailure) {
        showStaleVersionBanner();
      } else if (newlyAdded.length > 1 || failNotes.length > 0) {
        const totalRows = newlyAdded.reduce(
          (acc, it) => acc + it.table.rows.length,
          0,
        );
        const msgParts: string[] = [
          `本次成功载入 ${newlyAdded.length} 张表（合计 ${totalRows.toLocaleString('en-US')} 行），当前正在分析「${primaryItem.name}」`,
        ];
        if (isHighOverlapAppend) {
          msgParts.push('检测到表头高度一致，可直接一键纵向合并');
        }
        if (failNotes.length > 0) {
          msgParts.push(`部分跳过：${failNotes.join('；')}`);
        }
        showIngestBanner(
          dom,
          failNotes.length > 0 ? 'warn' : 'info',
          newlyAdded.length > 1 ? `已载入 ${newlyAdded.length} 张表` : '导入完成',
          msgParts.join(' · '),
          bannerAction,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '文件解析失败，请检查表格格式后重试。';
      if (isModuleLoadError(msg)) {
        showStaleVersionBanner();
        dom.statusText.textContent = '页面缓存已过期 · 请刷新页面后重试';
      } else {
        showIngestBanner(dom, 'error', '解析失败', msg);
        dom.statusText.textContent = '导入解析失败 · 已保留当前看板';
      }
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
    const files = dom.fileInput.files ? Array.from(dom.fileInput.files) : [];
    dom.fileInput.value = '';
    if (files.length > 0) {
      void ingestFiles(files);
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
    ensureAllCellsFilled();
    switchAct(keepAct);
    setInstantReadyFormula();
  });

  for (const [act, tabBtn] of dom.sheetTabs.entries()) {
    tabBtn.addEventListener('click', () => {
      const isInstantOrPaused =
        runMode === 'instant' ||
        swarm.isReducedMotion() ||
        dom.statusPill.classList.contains('is-paused');

      // Clicking Act 1 tab while Act 1 is actively playing keeps natural playback uninterrupted
      if (
        act === 1 &&
        currentAct === 1 &&
        !isInstantOrPaused &&
        dom.statusPill.classList.contains('is-playing')
      ) {
        return;
      }

      if (act > 1 || isInstantOrPaused) {
        ensureAllCellsFilled();
      }

      // Reset any in-progress chart state that hasn't completed so re-entering starts cleanly from step 1
      for (const spec of currentDashboard.charts) {
        if (!drawnCharts.has(spec.id)) {
          chartManager.resetProgressiveState(spec.id);
          progressiveRenderedCharts.delete(spec.id);
          announcedCharts.delete(spec.id);
          const ref = chartRefs.get(spec.id);
          if (ref) {
            ref.card.classList.remove('is-drawn');
            ref.card.classList.add('is-pending');
          }
        }
      }

      swarm.jumpToAct(act);
      if (isInstantOrPaused) {
        for (const spec of currentDashboard.charts) {
          if ((spec.act ?? 2) === act) {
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

  // ---------------- M3 & M5: Mapping Drawer, AI Insights, Fusion Hub & Export Wiring ----------------
  function closeExportMenu(): void {
    dom.exportWrap.classList.remove('is-open');
    dom.exportBtn.setAttribute('aria-expanded', 'false');
  }

  function setFusionTab(tab: 'append' | 'join'): void {
    const isAppend = tab === 'append';
    dom.fusionTabAppendBtn.classList.toggle('is-active', isAppend);
    dom.fusionTabJoinBtn.classList.toggle('is-active', !isAppend);
    dom.fusionTabAppendBtn.setAttribute('aria-selected', String(isAppend));
    dom.fusionTabJoinBtn.setAttribute('aria-selected', String(!isAppend));
    dom.fusionAppendPane.classList.toggle('is-active', isAppend);
    dom.fusionJoinPane.classList.toggle('is-active', !isAppend);
  }

  function openFusionModal(initialTab?: 'append' | 'join'): void {
    closeExportMenu();
    closeMappingDrawer();
    closeAiModal();
    if (initialTab) {
      setFusionTab(initialTab);
    } else if (workspaceTables.length >= 2) {
      const importedItems = workspaceTables.filter((t) => t.kind === 'imported');
      const pool = importedItems.length >= 2 ? importedItems : workspaceTables;
      const plan = planAutoFusion(pool);
      setFusionTab(plan.strategy === 'join' ? 'join' : 'append');
    } else {
      setFusionTab('append');
    }
    syncFusionUi(true);
    dom.fusionBackdrop.classList.add('is-open');
    dom.fusionModal.classList.add('is-open');
  }

  function closeFusionModal(): void {
    dom.fusionBackdrop.classList.remove('is-open');
    dom.fusionModal.classList.remove('is-open');
  }

  function openMappingDrawer(): void {
    closeExportMenu();
    closeAiModal();
    closeFusionModal();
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
    closeFusionModal();
    renderLocalInsightsList(dom.aiLocalList, currentLocalInsights);
    dom.aiBackdrop.classList.add('is-open');
    dom.aiModal.classList.add('is-open');
  }

  function closeAiModal(): void {
    dom.aiBackdrop.classList.remove('is-open');
    dom.aiModal.classList.remove('is-open');
  }

  dom.fusionBtn.addEventListener('click', () => {
    openFusionModal();
  });
  dom.fusionCloseBtn.addEventListener('click', closeFusionModal);
  dom.fusionBackdrop.addEventListener('click', closeFusionModal);

  dom.fusionAddMoreBtn.addEventListener('click', () => {
    dom.fileInput.click();
  });

  dom.fusionAutoMergeCheckbox.checked = autoMergeOnImport;
  dom.fusionAutoMergeCheckbox.addEventListener('change', () => {
    autoMergeOnImport = dom.fusionAutoMergeCheckbox.checked;
  });

  dom.fusionClearBtn.addEventListener('click', () => {
    workspaceTables.length = 0;
    activeWorkspaceTableId = null;
    autoMergedWorkspaceId = null;
    fusionAppendSelection.clear();
    fusionJoinLeftId = '';
    fusionJoinRightId = '';
    closeFusionModal();
    loadPreset(currentPresetId, true);
    showIngestBanner(dom, 'info', '已清空工作区', '已移除所有已载入的数据表，并恢复内置示例看板。');
  });

  dom.fusionTabAppendBtn.addEventListener('click', () => setFusionTab('append'));
  dom.fusionTabJoinBtn.addEventListener('click', () => setFusionTab('join'));

  dom.fusionAppendRunBtn.addEventListener('click', () => {
    runAppendOperation(
      Array.from(fusionAppendSelection),
      dom.fusionAppendNameInput.value.trim() || undefined,
      dom.fusionAddSourceColCheckbox.checked,
    );
  });

  dom.fusionJoinLeftSelect.addEventListener('change', () => {
    fusionJoinLeftId = dom.fusionJoinLeftSelect.value;
    refreshJoinCandidatesAndKeys(true);
  });

  dom.fusionJoinRightSelect.addEventListener('change', () => {
    fusionJoinRightId = dom.fusionJoinRightSelect.value;
    refreshJoinCandidatesAndKeys(true);
  });

  dom.fusionJoinLeftKeySelect.addEventListener('change', () => {
    fusionJoinLeftKey = dom.fusionJoinLeftKeySelect.value;
    refreshJoinCandidatesAndKeys(false);
  });

  dom.fusionJoinRightKeySelect.addEventListener('change', () => {
    fusionJoinRightKey = dom.fusionJoinRightKeySelect.value;
    refreshJoinCandidatesAndKeys(false);
  });

  dom.fusionJoinRunBtn.addEventListener('click', () => {
    runJoinOperation();
  });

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
      if (isModuleLoadError(msg)) {
        dom.statusText.textContent = '页面缓存已过期 · 请刷新页面后重试';
        showStaleVersionBanner();
      } else {
        dom.statusText.textContent = prevStatus || '导出失败';
        showIngestBanner(dom, 'error', '导出失败', msg);
      }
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
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      void ingestFiles(files);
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
      closeFusionModal();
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
