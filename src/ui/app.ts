import { getPresetBundle, listPresetBundles } from '../core/presets';
import type {
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  DashboardAct,
  DashboardSpec,
  DataTable,
  FlagAnomalyEvent,
  IngestResult,
  MetricSummary,
  PresetId,
  SwarmEvent,
} from '../core/types';
import { ChartManager } from '../engines/charts';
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

  const cleanedCells = new Set<string>();
  const litMetrics = new Set<string>();
  const drawnCharts = new Set<string>();
  const flaggedAnomalies = new Map<string, FlagAnomalyEvent>();
  const flaggedAnomalyList: FlagAnomalyEvent[] = [];
  let activeAnomaly: FlagAnomalyEvent | null = null;
  let fxPulseTimer: number | null = null;

  const swarm = new SwarmCanvasEngine({
    host: dom.overlayHost,
    cursorCount: 30,
    resolveTargetRect: (event) => resolveTargetRect(event),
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

  function resolveTargetRect(event: SwarmEvent): DOMRect | null {
    if (event.type === 'CLEAN_CELL' || event.type === 'FLAG_ANOMALY') {
      const cell = queryCellElement(`${event.rowIndex}:${event.columnKey}`);
      if (cell) {
        const wrapRect = dom.sheetScrollWrap.getBoundingClientRect();
        const cellRect = cell.getBoundingClientRect();
        const outOfView =
          cellRect.top < wrapRect.top ||
          cellRect.bottom > wrapRect.bottom ||
          cellRect.left < wrapRect.left ||
          cellRect.right > wrapRect.right;
        if (outOfView) {
          cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        return cell.getBoundingClientRect();
      }
      return null;
    }

    if (event.type === 'CALC_METRIC') {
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

  function applySwarmEvent(event: SwarmEvent): void {
    switch (event.type) {
      case 'CLEAN_CELL': {
        const key = `${event.rowIndex}:${event.columnKey}`;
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

    if (
      status.state === 'completed' &&
      (runMode === 'instant' || swarm.isReducedMotion())
    ) {
      setInstantReadyFormula();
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
    for (const evt of dashboard.events) {
      if (evt.type === 'CLEAN_CELL') {
        highlightRowIndices.add(evt.rowIndex);
        scheduledCleanKeys.add(`${evt.rowIndex}:${evt.columnKey}`);
      } else if (evt.type === 'FLAG_ANOMALY') {
        highlightRowIndices.add(evt.rowIndex);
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
    );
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

    dom.fxCellRef.textContent = 'A1';
    dom.fxFormula.textContent = `=SWARM.LOAD("${table.sourceName}")`;

    switchAct(1);
    swarm.load(dashboard.events);
    swarm.setSpeed(speed);

    if (startImmediately) {
      if (runMode === 'instant' || swarm.isReducedMotion()) {
        swarm.instantFinish();
        switchAct(1);
        setInstantReadyFormula();
      } else {
        swarm.play();
      }
    }
  }

  function loadPreset(presetId: PresetId, startImmediately = true): void {
    currentPresetId = presetId;
    setCustomPresetOption(dom.presetSelect, null);
    dom.presetSelect.value = presetId;
    hideIngestBanner(dom);

    const preset = getPresetBundle(presetId);
    hydrateDataset(preset.table, preset.dashboard, '内置确定性预设', startImmediately);
  }

  function presentIngestResult(result: IngestResult): void {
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
    metaBits.push('本地 Worker 计算');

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
    switchAct(keepAct);
    setInstantReadyFormula();
  });

  for (const [act, tabBtn] of dom.sheetTabs.entries()) {
    tabBtn.addEventListener('click', () => {
      swarm.jumpToAct(act);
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

  // ---------------- Global Drag & Drop + Paste Listeners ----------------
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
  window.addEventListener('paste', onPaste);

  // Initial mount: hydrate default ecommerce preset and launch Showcase playback
  loadPreset(currentPresetId, true);

  return {
    destroy: () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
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
