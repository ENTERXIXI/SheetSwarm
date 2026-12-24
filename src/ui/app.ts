import { getPresetBundle, listPresetBundles } from '../core/presets';
import type {
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  DashboardAct,
  FlagAnomalyEvent,
  MetricSummary,
  PresetBundle,
  PresetId,
  SwarmEvent,
} from '../core/types';
import { ChartManager } from '../engines/charts';
import {
  SwarmCanvasEngine,
  type SwarmSpeed,
  type SwarmStatus,
} from '../engines/swarm-canvas';
import {
  columnLetter,
  createWorkspaceDom,
  formatCellDisplay,
  populateCellContent,
  renderAnomalyPopover,
  renderBiGrid,
  renderKpiStrip,
  renderSheetTable,
  updateKpiCardLit,
  updateTogglePlayButton,
  type WorkspaceDom,
} from './views';

type RunMode = 'showcase' | 'instant';

export interface SheetSwarmAppHandle {
  destroy: () => void;
}

export function mountSheetSwarmApp(root: HTMLElement): SheetSwarmAppHandle {
  const allPresets = listPresetBundles();
  let currentPresetId: PresetId = 'ecommerce';
  let bundle: PresetBundle = getPresetBundle(currentPresetId);
  let runMode: RunMode = 'showcase';
  let currentAct: DashboardAct = 1;
  let speed: SwarmSpeed = 1;

  const dom: WorkspaceDom = createWorkspaceDom(root, allPresets, currentPresetId);
  const chartManager = new ChartManager();

  // Per-preset live state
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

  function resolveTargetRect(event: SwarmEvent): DOMRect | null {
    if (event.type === 'CLEAN_CELL' || event.type === 'FLAG_ANOMALY') {
      const selector = `[data-cell="${event.rowIndex}:${event.columnKey}"]`;
      const cell = dom.sheetTbody.querySelector<HTMLElement>(selector);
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
    dom.fxFormula.textContent = `=SWARM.READY("${bundle.table.sourceName}", ${bundle.table.rows.length}行×${bundle.table.columns.length}列)`;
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
        if (runMode === 'showcase') {
          pulseFxBar(
            cellRef,
            `=CLEAN_${event.rule.toUpperCase()}("${String(event.rawValue)}") → ${formatted}`,
          );
        }

        const td = dom.sheetTbody.querySelector<HTMLTableCellElement>(
          `[data-cell="${key}"]`,
        );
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
          if (runMode === 'showcase') {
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
        if (runMode === 'showcase') {
          pulseFxBar(
            `${columnLetter(colIdx)}${event.rowIndex + 2}`,
            `=ANOMALY_FLAG(${columnLetter(colIdx)}${event.rowIndex + 2})  // ${event.reason}`,
          );
        }

        const td = dom.sheetTbody.querySelector<HTMLTableCellElement>(
          `[data-cell="${key}"]`,
        );
        if (td && col) {
          populateCellContent(
            td,
            bundle.table.rows[event.rowIndex]?.[event.columnKey] ?? event.value,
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
          if (runMode === 'showcase') {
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
  }

  function hydratePreset(presetId: PresetId, startImmediately: boolean): void {
    currentPresetId = presetId;
    bundle = getPresetBundle(presetId);

    chartManager.disposeAll();
    cleanedCells.clear();
    litMetrics.clear();
    drawnCharts.clear();
    flaggedAnomalies.clear();
    flaggedAnomalyList.length = 0;
    activeAnomaly = null;

    chartSpecMap = new Map(bundle.dashboard.charts.map((c) => [c.id, c]));
    metricMap = new Map(bundle.dashboard.metrics.map((m) => [m.id, m]));
    columnMap = new Map(bundle.table.columns.map((c) => [c.key, c]));
    auditMap = new Map(
      bundle.table.auditLogs.map((a) => [`${a.rowIndex}:${a.columnKey}`, a]),
    );

    renderKpiStrip(dom.kpiStrip, bundle.dashboard.metrics, litMetrics);
    renderSheetTable(
      dom.sheetThead,
      dom.sheetTbody,
      bundle.table,
      cleanedCells,
      flaggedAnomalies,
    );
    renderAnomalyPopover(dom, null, [], openAnomaly);

    const act2Charts = bundle.dashboard.charts.filter((c) => c.act === 2);
    const act3Charts = bundle.dashboard.charts.filter((c) => c.act === 3);
    const refs2 = renderBiGrid(dom.act2Grid, act2Charts);
    const refs3 = renderBiGrid(dom.act3Grid, act3Charts);
    chartRefs = new Map([...refs2.entries(), ...refs3.entries()]);

    dom.footerMeta.textContent = `${bundle.table.sourceName} · ${bundle.table.rows.length} 行 × ${bundle.table.columns.length} 列 · 确定性算术校验`;
    dom.fxCellRef.textContent = 'A1';
    dom.fxFormula.textContent = `=SWARM.LOAD("${bundle.table.sourceName}")`;

    switchAct(1);
    swarm.load(bundle.dashboard.events);
    swarm.setSpeed(speed);

    if (startImmediately) {
      if (runMode === 'instant') {
        swarm.instantFinish();
        switchAct(1);
        setInstantReadyFormula();
      } else {
        swarm.play();
      }
    }
  }

  // ---------------- Event Bindings ----------------
  dom.presetSelect.addEventListener('change', () => {
    const nextId = dom.presetSelect.value as PresetId;
    hydratePreset(nextId, true);
  });

  dom.replayBtn.addEventListener('click', () => {
    runMode = 'showcase';
    dom.modeShowcaseBtn.classList.add('is-active');
    dom.modeInstantBtn.classList.remove('is-active');
    hydratePreset(currentPresetId, true);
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
      hydratePreset(currentPresetId, true);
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
    hydratePreset(currentPresetId, true);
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
      if (runMode === 'instant') {
        for (const spec of bundle.dashboard.charts) {
          if (spec.act === act && !drawnCharts.has(spec.id)) {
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

  // Initial mount: hydrate default ecommerce preset and launch Showcase playback
  hydratePreset(currentPresetId, true);

  return {
    destroy: () => {
      if (fxPulseTimer !== null) {
        window.clearTimeout(fxPulseTimer);
      }
      swarm.destroy();
      chartManager.disposeAll();
      root.innerHTML = '';
    },
  };
}
