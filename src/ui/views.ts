import type {
  CellValue,
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  DashboardAct,
  DataTable,
  FlagAnomalyEvent,
  MetricSummary,
  PresetBundle,
  PresetId,
} from '../core/types';
import type { SwarmSpeed } from '../engines/swarm-canvas';

const SVG_NS = 'http://www.w3.org/2000/svg';

function createIcon(pathData: string, viewBox = '0 0 24 24'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  svg.appendChild(path);
  return svg;
}

export const ICONS = {
  logo: () =>
    createIcon(
      'M3 5h18v14H3zM3 10h18M9 5v14M15 13l5 3-2.5 1.1L16.5 20 15 13z',
    ),
  replay: () => createIcon('M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5'),
  pause: () => createIcon('M9 6v12M15 6v12'),
  play: () => createIcon('M7 5l12 7-12 7V5z'),
  sparkles: () =>
    createIcon(
      'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3zM5 16l.8 2.2L8 19l-2.2.8L5 22l-.8-2.2L2 19l2.2-.8L5 16z',
    ),
  bolt: () => createIcon('M13 2L4 14h7l-1 8 9-12h-7l1-8z'),
  alert: () =>
    createIcon(
      'M12 9v4m0 4h.01M10.3 3.9L1.8 18.5A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    ),
  close: () => createIcon('M18 6L6 18M6 6l12 12'),
};

export interface WorkspaceDom {
  shell: HTMLElement;
  presetSelect: HTMLSelectElement;
  replayBtn: HTMLButtonElement;
  togglePlayBtn: HTMLButtonElement;
  speedButtons: Map<SwarmSpeed, HTMLButtonElement>;
  modeShowcaseBtn: HTMLButtonElement;
  modeInstantBtn: HTMLButtonElement;
  statusPill: HTMLElement;
  statusText: HTMLElement;
  statusCounter: HTMLElement;
  fxBar: HTMLElement;
  fxCellRef: HTMLElement;
  fxFormula: HTMLElement;
  fxMeta: HTMLElement;
  stageShell: HTMLElement;
  overlayHost: HTMLElement;
  actPanels: Map<DashboardAct, HTMLElement>;
  kpiStrip: HTMLElement;
  sheetScrollWrap: HTMLElement;
  sheetThead: HTMLTableSectionElement;
  sheetTbody: HTMLTableSectionElement;
  anomalyPopover: HTMLElement;
  anomalyBody: HTMLElement;
  anomalyTabs: HTMLElement;
  anomalyCloseBtn: HTMLButtonElement;
  act2Grid: HTMLElement;
  act3Grid: HTMLElement;
  sheetTabs: Map<DashboardAct, HTMLButtonElement>;
  footerMeta: HTMLElement;
}

export function columnLetter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function formatCellDisplay(value: CellValue, col: ColumnMeta): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'number') {
    if (col.type === 'currency') {
      return Number.isInteger(value)
        ? `¥${value.toLocaleString('en-US')}`
        : `¥${value.toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
    }
    if (col.type === 'percent') {
      const pct = (value * 100).toFixed(1);
      return `${value >= 0 ? '+' : ''}${pct}%`;
    }
    return Number.isInteger(value)
      ? value.toLocaleString('en-US')
      : value.toFixed(2);
  }
  return String(value);
}

export function createWorkspaceDom(
  root: HTMLElement,
  presets: PresetBundle[],
  initialPresetId: PresetId,
): WorkspaceDom {
  root.innerHTML = '';

  const shell = document.createElement('div');
  shell.className = 'app-shell';

  // ---------------- Ribbon ----------------
  const ribbon = document.createElement('header');
  ribbon.className = 'ribbon-bar';

  const ribbonLeft = document.createElement('div');
  ribbonLeft.className = 'ribbon-left';

  const brandGroup = document.createElement('div');
  brandGroup.className = 'brand-group';

  const brandLogo = document.createElement('span');
  brandLogo.className = 'brand-logo';
  brandLogo.appendChild(ICONS.logo());

  const brandTitle = document.createElement('span');
  brandTitle.className = 'brand-title';
  brandTitle.textContent = 'SheetSwarm';

  const brandBadge = document.createElement('span');
  brandBadge.className = 'brand-badge';
  brandBadge.textContent = '30 光标 AI 表格看板';

  brandGroup.append(brandLogo, brandTitle, brandBadge);

  const presetSelect = document.createElement('select');
  presetSelect.className = 'preset-select';
  presetSelect.setAttribute('aria-label', '选择预设数据集');
  for (const preset of presets) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.name;
    opt.selected = preset.id === initialPresetId;
    presetSelect.appendChild(opt);
  }

  ribbonLeft.append(brandGroup, presetSelect);

  const ribbonControls = document.createElement('div');
  ribbonControls.className = 'ribbon-controls';

  const replayBtn = document.createElement('button');
  replayBtn.type = 'button';
  replayBtn.className = 'btn btn-primary';
  replayBtn.append(ICONS.replay(), document.createTextNode('重播'));

  const togglePlayBtn = document.createElement('button');
  togglePlayBtn.type = 'button';
  togglePlayBtn.className = 'btn';
  togglePlayBtn.append(ICONS.pause(), document.createTextNode('暂停'));

  const speedGroup = document.createElement('div');
  speedGroup.className = 'segmented-group';
  speedGroup.setAttribute('role', 'group');
  speedGroup.setAttribute('aria-label', '播放倍速');

  const speedButtons = new Map<SwarmSpeed, HTMLButtonElement>();
  const speeds: SwarmSpeed[] = [1, 1.5, 2];
  for (const spd of speeds) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `seg-btn${spd === 1 ? ' is-active' : ''}`;
    btn.textContent = `${spd}x`;
    speedButtons.set(spd, btn);
    speedGroup.appendChild(btn);
  }

  const modeGroup = document.createElement('div');
  modeGroup.className = 'segmented-group';
  modeGroup.setAttribute('role', 'group');
  modeGroup.setAttribute('aria-label', '运行模式');

  const modeShowcaseBtn = document.createElement('button');
  modeShowcaseBtn.type = 'button';
  modeShowcaseBtn.className = 'seg-btn is-active';
  modeShowcaseBtn.append(ICONS.sparkles(), document.createTextNode('炫技模式'));

  const modeInstantBtn = document.createElement('button');
  modeInstantBtn.type = 'button';
  modeInstantBtn.className = 'seg-btn';
  modeInstantBtn.append(ICONS.bolt(), document.createTextNode('极速模式'));

  modeGroup.append(modeShowcaseBtn, modeInstantBtn);
  ribbonControls.append(replayBtn, togglePlayBtn, speedGroup, modeGroup);

  const ribbonRight = document.createElement('div');
  ribbonRight.className = 'ribbon-right';

  const statusPill = document.createElement('div');
  statusPill.className = 'status-pill';
  const statusDot = document.createElement('span');
  statusDot.className = 'status-dot';
  const statusText = document.createElement('span');
  statusText.className = 'status-text';
  statusText.textContent = '准备启动 30 代理蜂群…';
  const statusCounter = document.createElement('span');
  statusCounter.className = 'status-counter';
  statusCounter.textContent = '0/0';
  statusPill.append(statusDot, statusText, statusCounter);

  ribbonRight.appendChild(statusPill);
  ribbon.append(ribbonLeft, ribbonControls, ribbonRight);

  // ---------------- fx Formula Bar ----------------
  const fxBar = document.createElement('div');
  fxBar.className = 'fx-bar';
  fxBar.setAttribute('data-fx-bar', 'true');

  const fxCellRef = document.createElement('div');
  fxCellRef.className = 'fx-cell-ref';
  fxCellRef.textContent = 'A1';

  const fxIcon = document.createElement('span');
  fxIcon.className = 'fx-icon';
  fxIcon.textContent = 'fx';

  const fxFormula = document.createElement('div');
  fxFormula.className = 'fx-formula-input';
  fxFormula.textContent = '=SWARM.ANALYZE(A2:I19)';

  const fxMeta = document.createElement('div');
  fxMeta.className = 'fx-meta';
  fxMeta.textContent = '100% 本地浏览器确定性计算';

  fxBar.append(fxCellRef, fxIcon, fxFormula, fxMeta);

  // ---------------- Stage Shell ----------------
  const stageShell = document.createElement('main');
  stageShell.className = 'stage-shell';

  const actPanels = new Map<DashboardAct, HTMLElement>();

  // Act 1 Panel
  const act1Panel = document.createElement('section');
  act1Panel.className = 'act-panel is-active';
  act1Panel.setAttribute('data-act', '1');
  act1Panel.setAttribute('aria-label', '经营明细表');

  const kpiStrip = document.createElement('div');
  kpiStrip.className = 'kpi-strip';

  const sheetCard = document.createElement('div');
  sheetCard.className = 'sheet-card';

  const sheetScrollWrap = document.createElement('div');
  sheetScrollWrap.className = 'sheet-scroll-wrap';

  const sheetTable = document.createElement('table');
  sheetTable.className = 'sheet-table';
  const sheetThead = document.createElement('thead');
  const sheetTbody = document.createElement('tbody');
  sheetTable.append(sheetThead, sheetTbody);
  sheetScrollWrap.appendChild(sheetTable);

  const anomalyPopover = document.createElement('aside');
  anomalyPopover.className = 'anomaly-popover';
  anomalyPopover.setAttribute('aria-live', 'polite');

  const anomalyHeader = document.createElement('div');
  anomalyHeader.className = 'anomaly-header';

  const anomalyTitle = document.createElement('div');
  anomalyTitle.className = 'anomaly-title';
  anomalyTitle.append(ICONS.alert(), document.createTextNode('蜂群异动归因预警'));

  const anomalyCloseBtn = document.createElement('button');
  anomalyCloseBtn.type = 'button';
  anomalyCloseBtn.className = 'anomaly-close';
  anomalyCloseBtn.setAttribute('aria-label', '关闭异动提示');
  anomalyCloseBtn.appendChild(ICONS.close());

  anomalyHeader.append(anomalyTitle, anomalyCloseBtn);

  const anomalyBody = document.createElement('p');
  anomalyBody.className = 'anomaly-body';

  const anomalyTabs = document.createElement('div');
  anomalyTabs.className = 'anomaly-tabs';

  anomalyPopover.append(anomalyHeader, anomalyBody, anomalyTabs);
  sheetCard.append(sheetScrollWrap, anomalyPopover);
  act1Panel.append(kpiStrip, sheetCard);
  actPanels.set(1, act1Panel);

  // Act 2 Panel
  const act2Panel = document.createElement('section');
  act2Panel.className = 'act-panel';
  act2Panel.setAttribute('data-act', '2');
  act2Panel.setAttribute('aria-label', '区域洞察');

  const act2Grid = document.createElement('div');
  act2Grid.className = 'bi-grid';
  act2Panel.appendChild(act2Grid);
  actPanels.set(2, act2Panel);

  // Act 3 Panel
  const act3Panel = document.createElement('section');
  act3Panel.className = 'act-panel';
  act3Panel.setAttribute('data-act', '3');
  act3Panel.setAttribute('aria-label', '综合大屏');

  const act3Grid = document.createElement('div');
  act3Grid.className = 'bi-grid';
  act3Panel.appendChild(act3Grid);
  actPanels.set(3, act3Panel);

  // Top Swarm Overlay Host (covers both fx formula bar and stage panels)
  const overlayHost = document.createElement('div');
  overlayHost.className = 'swarm-overlay-host';

  stageShell.append(act1Panel, act2Panel, act3Panel);

  const workspaceBody = document.createElement('div');
  workspaceBody.className = 'workspace-body';
  workspaceBody.append(fxBar, stageShell, overlayHost);

  // ---------------- Bottom Sheet Tabs ----------------
  const sheetTabsBar = document.createElement('footer');
  sheetTabsBar.className = 'sheet-tabs-bar';

  const tabsList = document.createElement('nav');
  tabsList.className = 'sheet-tabs';
  tabsList.setAttribute('aria-label', '工作表页签');

  const tabDefinitions: Array<{ act: DashboardAct; label: string }> = [
    { act: 1, label: '① 经营明细表' },
    { act: 2, label: '② 区域洞察' },
    { act: 3, label: '③ 综合大屏' },
  ];

  const sheetTabs = new Map<DashboardAct, HTMLButtonElement>();
  for (const def of tabDefinitions) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `sheet-tab${def.act === 1 ? ' is-active' : ''}`;
    tab.textContent = def.label;
    sheetTabs.set(def.act, tab);
    tabsList.appendChild(tab);
  }

  const footerMeta = document.createElement('div');
  footerMeta.className = 'sheet-footer-meta';

  sheetTabsBar.append(tabsList, footerMeta);

  shell.append(ribbon, workspaceBody, sheetTabsBar);
  root.appendChild(shell);

  return {
    shell,
    presetSelect,
    replayBtn,
    togglePlayBtn,
    speedButtons,
    modeShowcaseBtn,
    modeInstantBtn,
    statusPill,
    statusText,
    statusCounter,
    fxBar,
    fxCellRef,
    fxFormula,
    fxMeta,
    stageShell,
    overlayHost,
    actPanels,
    kpiStrip,
    sheetScrollWrap,
    sheetThead,
    sheetTbody,
    anomalyPopover,
    anomalyBody,
    anomalyTabs,
    anomalyCloseBtn,
    act2Grid,
    act3Grid,
    sheetTabs,
    footerMeta,
  };
}

export function renderKpiStrip(
  container: HTMLElement,
  metrics: MetricSummary[],
  litMetricIds: Set<string>,
): void {
  container.innerHTML = '';
  for (const metric of metrics) {
    const card = document.createElement('article');
    card.className = `kpi-card${litMetricIds.has(metric.id) ? ' is-lit' : ''}`;
    card.setAttribute('data-metric-id', metric.id);

    const top = document.createElement('div');
    top.className = 'kpi-card-top';

    const label = document.createElement('span');
    label.className = 'kpi-label';
    label.textContent = metric.label;

    const formulaTag = document.createElement('span');
    formulaTag.className = 'kpi-formula-tag';
    formulaTag.textContent = metric.formula ?? '';
    formulaTag.title = metric.formula ?? '';

    top.append(label, formulaTag);

    const valRow = document.createElement('div');
    valRow.className = 'kpi-value-row';

    const valueEl = document.createElement('span');
    valueEl.className = 'kpi-value';
    valueEl.textContent = litMetricIds.has(metric.id)
      ? metric.formattedValue
      : '计算中…';

    valRow.appendChild(valueEl);

    if (metric.deltaPercent !== undefined) {
      const delta = document.createElement('span');
      const cls =
        metric.deltaPercent > 0
          ? 'is-pos'
          : metric.deltaPercent < 0
            ? 'is-neg'
            : 'is-flat';
      delta.className = `kpi-delta ${cls}`;
      delta.textContent =
        metric.deltaPercent === 0
          ? '峰值'
          : `${metric.deltaPercent > 0 ? '+' : ''}${metric.deltaPercent.toFixed(1)}%`;
      valRow.appendChild(delta);
    }

    card.append(top, valRow);
    container.appendChild(card);
  }
}

export function updateKpiCardLit(
  container: HTMLElement,
  metric: MetricSummary,
): void {
  const card = container.querySelector<HTMLElement>(
    `[data-metric-id="${metric.id}"]`,
  );
  if (!card) {
    return;
  }
  card.classList.add('is-lit');
  const valEl = card.querySelector<HTMLElement>('.kpi-value');
  if (valEl) {
    valEl.textContent = metric.formattedValue;
  }
}

export function renderSheetTable(
  thead: HTMLTableSectionElement,
  tbody: HTMLTableSectionElement,
  table: DataTable,
  cleanedKeys: Set<string>,
  anomalyMap: Map<string, FlagAnomalyEvent>,
): void {
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const auditByCell = new Map<string, CleanAuditEntry>();
  for (const log of table.auditLogs) {
    auditByCell.set(`${log.rowIndex}:${log.columnKey}`, log);
  }

  // Row 1: Spreadsheet column letters (A, B, C...)
  const letterTr = document.createElement('tr');
  const cornerLetter = document.createElement('th');
  cornerLetter.className = 'row-num-col col-letter-head';
  cornerLetter.textContent = '';
  letterTr.appendChild(cornerLetter);

  table.columns.forEach((col, idx) => {
    const th = document.createElement('th');
    th.className = 'col-letter-head';
    th.textContent = columnLetter(idx);
    th.setAttribute('data-col-key', col.key);
    letterTr.appendChild(th);
  });
  thead.appendChild(letterTr);

  // Row 2: Column labels
  const labelTr = document.createElement('tr');
  labelTr.className = 'col-name-row';
  const cornerLabel = document.createElement('th');
  cornerLabel.className = 'row-num-col';
  cornerLabel.textContent = '#';
  labelTr.appendChild(cornerLabel);

  for (const col of table.columns) {
    const th = document.createElement('th');
    const isNum =
      col.type === 'currency' || col.type === 'number' || col.type === 'percent';
    if (isNum) {
      th.className = 'is-numeric';
    }
    th.textContent = col.label;
    labelTr.appendChild(th);
  }
  thead.appendChild(labelTr);

  // Data rows
  table.rows.forEach((row, rowIdx) => {
    const tr = document.createElement('tr');

    const rowNumTd = document.createElement('td');
    rowNumTd.className = 'row-num-col';
    rowNumTd.textContent = String(rowIdx + 1);
    tr.appendChild(rowNumTd);

    for (const col of table.columns) {
      const td = document.createElement('td');
      const cellKey = `${rowIdx}:${col.key}`;
      td.setAttribute('data-cell', cellKey);

      const isNum =
        col.type === 'currency' ||
        col.type === 'number' ||
        col.type === 'percent';
      if (isNum) {
        td.classList.add('is-numeric');
      }
      if (col.type === 'currency') {
        td.classList.add('is-core-metric');
      }

      const audit = auditByCell.get(cellKey);
      const isCleaned = cleanedKeys.has(cellKey);
      const anomaly = anomalyMap.get(cellKey);

      populateCellContent(td, row[col.key], col, audit, isCleaned, anomaly);
      tr.appendChild(td);
    }

    tbody.appendChild(tr);
  });
}

export function populateCellContent(
  td: HTMLTableCellElement,
  cleanedValue: CellValue,
  col: ColumnMeta,
  audit: CleanAuditEntry | undefined,
  isCleaned: boolean,
  anomaly: FlagAnomalyEvent | undefined,
): void {
  td.innerHTML = '';
  td.classList.remove('cell-dirty', 'cell-cleaned', 'cell-anomaly');
  td.removeAttribute('title');

  if (audit && !isCleaned) {
    td.classList.add('cell-dirty');
    td.textContent = String(audit.rawValue ?? '');
    td.title = `待清洗脏值（规则：${audit.rule}）`;
    return;
  }

  if (col.type === 'percent' && typeof cleanedValue === 'number') {
    const pill = document.createElement('span');
    pill.className = `delta-pill ${cleanedValue >= 0 ? 'is-up' : 'is-down'}`;
    pill.textContent = formatCellDisplay(cleanedValue, col);
    td.appendChild(pill);
  } else {
    td.textContent = formatCellDisplay(cleanedValue, col);
  }

  if (audit && isCleaned) {
    td.classList.add('cell-cleaned');
    const badge = document.createElement('span');
    badge.className = 'cell-audit-badge';
    badge.textContent = '已清洗';
    td.appendChild(badge);
    td.title = `原值：${String(audit.rawValue)} → ${formatCellDisplay(cleanedValue, col)}（${audit.note ?? audit.rule}）`;
  }

  if (anomaly) {
    td.classList.add('cell-anomaly');
    const dot = document.createElement('span');
    dot.className = 'cell-anomaly-dot';
    td.appendChild(dot);
    td.title = `异动预警：${anomaly.reason}`;
  }
}

export function renderBiGrid(
  container: HTMLElement,
  charts: ChartSpec[],
): Map<string, { card: HTMLElement; canvasBox: HTMLElement }> {
  container.innerHTML = '';
  const map = new Map<string, { card: HTMLElement; canvasBox: HTMLElement }>();

  for (const spec of charts) {
    const card = document.createElement('article');
    card.className = 'chart-card is-pending';
    card.setAttribute('data-chart-id', spec.id);

    const head = document.createElement('div');
    head.className = 'chart-card-head';

    const titleWrap = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'chart-card-title';
    title.textContent = spec.title;
    titleWrap.appendChild(title);

    if (spec.subtitle) {
      const sub = document.createElement('p');
      sub.className = 'chart-card-sub';
      sub.textContent = spec.subtitle;
      titleWrap.appendChild(sub);
    }

    const kindPill = document.createElement('span');
    kindPill.className = 'chart-kind-pill';
    kindPill.textContent = spec.kind;

    head.append(titleWrap, kindPill);

    const canvasBox = document.createElement('div');
    canvasBox.className = 'chart-canvas-box';

    const waitingHint = document.createElement('div');
    waitingHint.className = 'chart-waiting-hint';
    waitingHint.textContent = '等待多光标蜂群施工绘制…';

    card.append(head, canvasBox, waitingHint);
    container.appendChild(card);

    map.set(spec.id, { card, canvasBox });
  }

  return map;
}

export function renderAnomalyPopover(
  dom: WorkspaceDom,
  active: FlagAnomalyEvent | null,
  allAnomalies: FlagAnomalyEvent[],
  onSelect: (evt: FlagAnomalyEvent) => void,
): void {
  if (!active || allAnomalies.length === 0) {
    dom.anomalyPopover.classList.remove('is-open');
    return;
  }

  dom.anomalyPopover.classList.add('is-open');
  dom.anomalyBody.textContent = `第 ${active.rowIndex + 1} 行 · ${active.reason}`;

  dom.anomalyTabs.innerHTML = '';
  allAnomalies.forEach((evt, idx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `anomaly-chip${evt.id === active.id ? ' is-active' : ''}`;
    chip.textContent = `异动 #${idx + 1}（行 ${evt.rowIndex + 1}）`;
    chip.addEventListener('click', () => onSelect(evt));
    dom.anomalyTabs.appendChild(chip);
  });
}

export function updateTogglePlayButton(
  btn: HTMLButtonElement,
  isPaused: boolean,
): void {
  btn.innerHTML = '';
  if (isPaused) {
    btn.append(ICONS.play(), document.createTextNode('继续'));
  } else {
    btn.append(ICONS.pause(), document.createTextNode('暂停'));
  }
}
