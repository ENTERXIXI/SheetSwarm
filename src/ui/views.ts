import { AI_ENDPOINT_PRESETS } from '../core/ai-client';
import type {
  CellValue,
  ChartSpec,
  CleanAuditEntry,
  ColumnMeta,
  DashboardAct,
  DashboardSpec,
  DataTable,
  FlagAnomalyEvent,
  InsightItem,
  MetricSummary,
  PresetBundle,
  PresetId,
  ProfileOverrides,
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
  upload: () =>
    createIcon(
      'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
    ),
  sliders: () =>
    createIcon(
      'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4',
    ),
  brain: () =>
    createIcon(
      'M12 3a5 5 0 0 0-5 5c0 1.4.6 2.6 1.5 3.5L9 15h6l.5-3.5A5 5 0 0 0 12 3zM9 18h6M10 21h4',
    ),
  download: () =>
    createIcon(
      'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
    ),
  chevronDown: () => createIcon('M6 9l6 6 6-6'),
};

export type BannerTone = 'info' | 'warn' | 'error';

export interface WorkspaceDom {
  shell: HTMLElement;
  presetSelect: HTMLSelectElement;
  importBtn: HTMLButtonElement;
  fileInput: HTMLInputElement;
  replayBtn: HTMLButtonElement;
  togglePlayBtn: HTMLButtonElement;
  speedButtons: Map<SwarmSpeed, HTMLButtonElement>;
  modeShowcaseBtn: HTMLButtonElement;
  modeInstantBtn: HTMLButtonElement;
  mappingBtn: HTMLButtonElement;
  aiBtn: HTMLButtonElement;
  exportWrap: HTMLElement;
  exportBtn: HTMLButtonElement;
  exportMenu: HTMLElement;
  exportXlsxBtn: HTMLButtonElement;
  exportPngBtn: HTMLButtonElement;
  exportHtmlBtn: HTMLButtonElement;
  statusPill: HTMLElement;
  statusText: HTMLElement;
  statusCounter: HTMLElement;
  fxBar: HTMLElement;
  fxCellRef: HTMLElement;
  fxFormula: HTMLElement;
  fxMeta: HTMLElement;
  ingestBanner: HTMLElement;
  ingestBannerBadge: HTMLElement;
  ingestBannerText: HTMLElement;
  ingestBannerCloseBtn: HTMLButtonElement;
  dropOverlay: HTMLElement;
  stageShell: HTMLElement;
  overlayHost: HTMLElement;
  actPanels: Map<DashboardAct, HTMLElement>;
  kpiStrip: HTMLElement;
  sheetTruncationBar: HTMLElement;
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
  // M3 Mapping Drawer
  mappingBackdrop: HTMLElement;
  mappingDrawer: HTMLElement;
  mappingCloseBtn: HTMLButtonElement;
  mappingBadge: HTMLElement;
  mappingPrimaryMetric: HTMLSelectElement;
  mappingSecondaryMetric: HTMLSelectElement;
  mappingPrimaryDim: HTMLSelectElement;
  mappingSecondaryDim: HTMLSelectElement;
  mappingApplyBtn: HTMLButtonElement;
  mappingResetBtn: HTMLButtonElement;
  // M3 AI Insights Modal
  aiBackdrop: HTMLElement;
  aiModal: HTMLElement;
  aiCloseBtn: HTMLButtonElement;
  aiLocalList: HTMLElement;
  aiStreamSection: HTMLElement;
  aiStreamOutput: HTMLElement;
  aiStreamStatus: HTMLElement;
  aiPresetButtons: Map<string, HTMLButtonElement>;
  aiBaseUrlInput: HTMLInputElement;
  aiModelInput: HTMLInputElement;
  aiApiKeyInput: HTMLInputElement;
  aiRememberCheckbox: HTMLInputElement;
  aiClearKeyBtn: HTMLButtonElement;
  aiGenerateBtn: HTMLButtonElement;
  aiAbortBtn: HTMLButtonElement;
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
  brandBadge.textContent = '多智能体协同表格看板';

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

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'btn btn-import';
  importBtn.title = '支持导入 .csv / .tsv / .txt / .xlsx，也可直接拖拽或 Ctrl+V 粘贴';
  importBtn.append(ICONS.upload(), document.createTextNode('导入表格'));

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.csv,.tsv,.txt,.xlsx';
  fileInput.className = 'sr-file-input';
  fileInput.setAttribute('aria-label', '选择要导入的表格文件');

  const importHint = document.createElement('span');
  importHint.className = 'import-hint';
  importHint.textContent = '拖拽 / Ctrl+V';

  ribbonLeft.append(brandGroup, presetSelect, importBtn, fileInput, importHint);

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
  const speeds: SwarmSpeed[] = [0.5, 1, 1.5, 2];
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

  const mappingBtn = document.createElement('button');
  mappingBtn.type = 'button';
  mappingBtn.className = 'btn btn-m3';
  mappingBtn.title = '手动调整主/次指标与主/次分类维度并重算看板';
  mappingBtn.append(ICONS.sliders(), document.createTextNode('口径微调'));

  const aiBtn = document.createElement('button');
  aiBtn.type = 'button';
  aiBtn.className = 'btn btn-m3 btn-ai';
  aiBtn.title = '查看本地确定性摘要，或可选接入脱敏 OpenAI 兼容模型生成洞察';
  aiBtn.append(ICONS.brain(), document.createTextNode('AI 洞察'));

  const exportWrap = document.createElement('div');
  exportWrap.className = 'export-dropdown';

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'btn btn-export';
  exportBtn.setAttribute('aria-haspopup', 'menu');
  exportBtn.setAttribute('aria-expanded', 'false');
  exportBtn.append(
    ICONS.download(),
    document.createTextNode('导出交付'),
    ICONS.chevronDown(),
  );

  const exportMenu = document.createElement('div');
  exportMenu.className = 'export-menu';
  exportMenu.setAttribute('role', 'menu');

  const exportXlsxBtn = document.createElement('button');
  exportXlsxBtn.type = 'button';
  exportXlsxBtn.className = 'export-menu-item';
  exportXlsxBtn.setAttribute('role', 'menuitem');
  const xlsxMain = document.createElement('span');
  xlsxMain.className = 'export-item-title';
  xlsxMain.textContent = '导出三页式 .xlsx 成品';
  const xlsxSub = document.createElement('span');
  xlsxSub.className = 'export-item-sub';
  xlsxSub.textContent = '清洗明细 + 真 SUMIF 公式汇总 + 2x 高清图表';
  exportXlsxBtn.append(xlsxMain, xlsxSub);

  const exportPngBtn = document.createElement('button');
  exportPngBtn.type = 'button';
  exportPngBtn.className = 'export-menu-item';
  exportPngBtn.setAttribute('role', 'menuitem');
  const pngMain = document.createElement('span');
  pngMain.className = 'export-item-title';
  pngMain.textContent = '导出高清 PNG 长图';
  const pngSub = document.createElement('span');
  pngSub.className = 'export-item-sub';
  pngSub.textContent = 'Retina 2x 原生合成 · 适合手机与汇报分享';
  exportPngBtn.append(pngMain, pngSub);

  const exportHtmlBtn = document.createElement('button');
  exportHtmlBtn.type = 'button';
  exportHtmlBtn.className = 'export-menu-item';
  exportHtmlBtn.setAttribute('role', 'menuitem');
  const htmlMain = document.createElement('span');
  htmlMain.className = 'export-item-title';
  htmlMain.textContent = '导出离线 HTML 报告';
  const htmlSub = document.createElement('span');
  htmlSub.className = 'export-item-sub';
  htmlSub.textContent = '单文件自包含 · 零外链双击即开';
  exportHtmlBtn.append(htmlMain, htmlSub);

  exportMenu.append(exportXlsxBtn, exportPngBtn, exportHtmlBtn);
  exportWrap.append(exportBtn, exportMenu);

  ribbonControls.append(
    replayBtn,
    togglePlayBtn,
    speedGroup,
    modeGroup,
    mappingBtn,
    aiBtn,
    exportWrap,
  );

  const ribbonRight = document.createElement('div');
  ribbonRight.className = 'ribbon-right';

  const statusPill = document.createElement('div');
  statusPill.className = 'status-pill';
  const statusDot = document.createElement('span');
  statusDot.className = 'status-dot';
  const statusText = document.createElement('span');
  statusText.className = 'status-text';
  statusText.textContent = '准备启动协同代理…';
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

  // ---------------- Non-Blocking Ingest Notice Banner ----------------
  const ingestBanner = document.createElement('div');
  ingestBanner.className = 'ingest-banner';
  ingestBanner.setAttribute('role', 'status');
  ingestBanner.setAttribute('aria-live', 'polite');

  const ingestBannerContent = document.createElement('div');
  ingestBannerContent.className = 'ingest-banner-content';

  const ingestBannerBadge = document.createElement('span');
  ingestBannerBadge.className = 'ingest-banner-badge';

  const ingestBannerText = document.createElement('span');
  ingestBannerText.className = 'ingest-banner-text';

  ingestBannerContent.append(ingestBannerBadge, ingestBannerText);

  const ingestBannerCloseBtn = document.createElement('button');
  ingestBannerCloseBtn.type = 'button';
  ingestBannerCloseBtn.className = 'ingest-banner-close';
  ingestBannerCloseBtn.setAttribute('aria-label', '关闭提示条');
  ingestBannerCloseBtn.appendChild(ICONS.close());

  ingestBanner.append(ingestBannerContent, ingestBannerCloseBtn);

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

  const sheetTruncationBar = document.createElement('div');
  sheetTruncationBar.className = 'sheet-truncation-bar';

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
  sheetCard.append(sheetTruncationBar, sheetScrollWrap, anomalyPopover);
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
  workspaceBody.append(fxBar, ingestBanner, stageShell, overlayHost);

  // ---------------- Full-Workspace Drag & Drop Overlay ----------------
  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'drop-overlay';
  dropOverlay.setAttribute('aria-hidden', 'true');

  const dropCard = document.createElement('div');
  dropCard.className = 'drop-overlay-card';

  const dropIcon = document.createElement('div');
  dropIcon.className = 'drop-overlay-icon';
  dropIcon.appendChild(ICONS.upload());

  const dropTitle = document.createElement('h2');
  dropTitle.className = 'drop-overlay-title';
  dropTitle.textContent = '松开鼠标，立即启动本地协同解析';

  const dropSub = document.createElement('p');
  dropSub.className = 'drop-overlay-sub';
  dropSub.textContent =
    '支持 .csv / .tsv / .txt / .xlsx（自动探测 GB18030、跳过账单说明行，单文件上限 20MB，100% 本地不上传）';

  dropCard.append(dropIcon, dropTitle, dropSub);
  dropOverlay.appendChild(dropCard);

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

  // ---------------- M3: Mapping Adjustment Slide-out Drawer ----------------
  const mappingBackdrop = document.createElement('div');
  mappingBackdrop.className = 'modal-backdrop';
  mappingBackdrop.setAttribute('aria-hidden', 'true');

  const mappingDrawer = document.createElement('aside');
  mappingDrawer.className = 'mapping-drawer';
  mappingDrawer.setAttribute('role', 'dialog');
  mappingDrawer.setAttribute('aria-label', '口径微调抽屉');

  const mappingHead = document.createElement('div');
  mappingHead.className = 'panel-header';

  const mappingTitleGroup = document.createElement('div');
  mappingTitleGroup.className = 'panel-title-group';
  const mappingTitle = document.createElement('h2');
  mappingTitle.className = 'panel-title';
  mappingTitle.textContent = '分析口径微调';
  const mappingBadge = document.createElement('span');
  mappingBadge.className = 'panel-status-badge';
  mappingBadge.textContent = '自动推荐';
  mappingTitleGroup.append(mappingTitle, mappingBadge);

  const mappingCloseBtn = document.createElement('button');
  mappingCloseBtn.type = 'button';
  mappingCloseBtn.className = 'panel-close-btn';
  mappingCloseBtn.setAttribute('aria-label', '关闭口径微调抽屉');
  mappingCloseBtn.appendChild(ICONS.close());

  mappingHead.append(mappingTitleGroup, mappingCloseBtn);

  const mappingBody = document.createElement('div');
  mappingBody.className = 'panel-body';

  const mappingHint = document.createElement('p');
  mappingHint.className = 'panel-desc';
  mappingHint.textContent =
    '自定义主/次汇总指标与主/次分类维度，点击「应用重算」立即基于全量数据确定性刷新 KPI 与全部图表。';

  const createFieldGroup = (
    labelText: string,
    id: string,
  ): { wrap: HTMLElement; select: HTMLSelectElement } => {
    const wrap = document.createElement('label');
    wrap.className = 'form-field';
    wrap.htmlFor = id;
    const lbl = document.createElement('span');
    lbl.className = 'form-label';
    lbl.textContent = labelText;
    const sel = document.createElement('select');
    sel.className = 'form-select';
    sel.id = id;
    wrap.append(lbl, sel);
    return { wrap, select: sel };
  };

  const fPrimaryMetric = createFieldGroup('主指标（KPI / 主聚合值）', 'ss-primary-metric');
  const fSecondaryMetric = createFieldGroup('次指标（对比趋势 / 气泡 X 轴）', 'ss-secondary-metric');
  const fPrimaryDim = createFieldGroup('主分类维度（占比 / 排行 / 树图父层）', 'ss-primary-dim');
  const fSecondaryDim = createFieldGroup('次分类维度（热力 / 桑基 / 树图子层）', 'ss-secondary-dim');

  mappingBody.append(
    mappingHint,
    fPrimaryMetric.wrap,
    fSecondaryMetric.wrap,
    fPrimaryDim.wrap,
    fSecondaryDim.wrap,
  );

  const mappingFoot = document.createElement('div');
  mappingFoot.className = 'panel-footer';

  const mappingResetBtn = document.createElement('button');
  mappingResetBtn.type = 'button';
  mappingResetBtn.className = 'btn';
  mappingResetBtn.textContent = '恢复自动';

  const mappingApplyBtn = document.createElement('button');
  mappingApplyBtn.type = 'button';
  mappingApplyBtn.className = 'btn btn-primary';
  mappingApplyBtn.textContent = '应用重算';

  mappingFoot.append(mappingResetBtn, mappingApplyBtn);
  mappingDrawer.append(mappingHead, mappingBody, mappingFoot);

  // ---------------- M3: Sanitized AI Insights Modal ----------------
  const aiBackdrop = document.createElement('div');
  aiBackdrop.className = 'modal-backdrop';
  aiBackdrop.setAttribute('aria-hidden', 'true');

  const aiModal = document.createElement('section');
  aiModal.className = 'ai-modal';
  aiModal.setAttribute('role', 'dialog');
  aiModal.setAttribute('aria-label', '经营洞察与脱敏 AI 摘要');

  const aiHead = document.createElement('div');
  aiHead.className = 'panel-header';

  const aiTitleGroup = document.createElement('div');
  aiTitleGroup.className = 'panel-title-group';
  const aiTitle = document.createElement('h2');
  aiTitle.className = 'panel-title';
  aiTitle.textContent = '经营洞察与脱敏 AI 摘要';
  const aiPrivacyTag = document.createElement('span');
  aiPrivacyTag.className = 'privacy-pill';
  aiPrivacyTag.textContent = '原始明细零上传';
  aiTitleGroup.append(aiTitle, aiPrivacyTag);

  const aiCloseBtn = document.createElement('button');
  aiCloseBtn.type = 'button';
  aiCloseBtn.className = 'panel-close-btn';
  aiCloseBtn.setAttribute('aria-label', '关闭 AI 洞察弹窗');
  aiCloseBtn.appendChild(ICONS.close());

  aiHead.append(aiTitleGroup, aiCloseBtn);

  const aiBody = document.createElement('div');
  aiBody.className = 'panel-body';

  const aiLocalHeading = document.createElement('div');
  aiLocalHeading.className = 'ai-section-label';
  aiLocalHeading.textContent = '免费本地确定性洞察（零 API Key · 100% 本地算术生成）';

  const aiLocalList = document.createElement('div');
  aiLocalList.className = 'ai-local-list';

  const aiStreamSection = document.createElement('div');
  aiStreamSection.className = 'ai-stream-box';
  const aiStreamHead = document.createElement('div');
  aiStreamHead.className = 'ai-stream-head';
  const aiStreamTitle = document.createElement('span');
  aiStreamTitle.textContent = 'AI 深度解读（基于脱敏统计摘要）';
  const aiStreamStatus = document.createElement('span');
  aiStreamStatus.className = 'ai-stream-status';
  aiStreamStatus.textContent = '未生成';
  aiStreamHead.append(aiStreamTitle, aiStreamStatus);

  const aiStreamOutput = document.createElement('div');
  aiStreamOutput.className = 'ai-stream-output';
  aiStreamOutput.textContent = '配置下方 OpenAI 兼容接口（或本地 Ollama）后，点击「生成 AI 洞察」即可流式输出中文深度建议。';

  aiStreamSection.append(aiStreamHead, aiStreamOutput);

  const aiConfigDetails = document.createElement('details');
  aiConfigDetails.className = 'ai-config-details';

  const aiConfigSummary = document.createElement('summary');
  aiConfigSummary.className = 'ai-config-summary';
  aiConfigSummary.textContent = '可选：配置 OpenAI 兼容 API / 本地 Ollama（仅发送脱敏摘要）';

  const aiConfigInner = document.createElement('div');
  aiConfigInner.className = 'ai-config-inner';

  const aiPresetRow = document.createElement('div');
  aiPresetRow.className = 'ai-preset-row';
  const aiPresetLbl = document.createElement('span');
  aiPresetLbl.className = 'ai-preset-lbl';
  aiPresetLbl.textContent = '快捷填充：';
  aiPresetRow.appendChild(aiPresetLbl);

  const aiPresetButtons = new Map<string, HTMLButtonElement>();
  for (const preset of AI_ENDPOINT_PRESETS) {
    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'ai-preset-chip';
    pBtn.textContent = preset.label;
    aiPresetButtons.set(preset.id, pBtn);
    aiPresetRow.appendChild(pBtn);
  }

  const createTextInput = (
    labelText: string,
    id: string,
    type: 'text' | 'url' | 'password',
    placeholder: string,
  ): { wrap: HTMLElement; input: HTMLInputElement } => {
    const wrap = document.createElement('label');
    wrap.className = 'form-field';
    wrap.htmlFor = id;
    const lbl = document.createElement('span');
    lbl.className = 'form-label';
    lbl.textContent = labelText;
    const input = document.createElement('input');
    input.className = 'form-input';
    input.id = id;
    input.type = type;
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    wrap.append(lbl, input);
    return { wrap, input };
  };

  const fBaseUrl = createTextInput(
    '接口地址（Base URL）',
    'ss-ai-baseurl',
    'url',
    'https://api.deepseek.com/v1 或 http://localhost:11434/v1',
  );
  const fModel = createTextInput(
    '模型名称（Model）',
    'ss-ai-model',
    'text',
    'deepseek-chat / gpt-4o-mini / qwen2.5:7b',
  );
  const fApiKey = createTextInput(
    'API Key（本地 Ollama 可留空）',
    'ss-ai-apikey',
    'password',
    'sk-...',
  );

  const aiPersistRow = document.createElement('div');
  aiPersistRow.className = 'ai-persist-row';

  const rememberLbl = document.createElement('label');
  rememberLbl.className = 'checkbox-label';
  const aiRememberCheckbox = document.createElement('input');
  aiRememberCheckbox.type = 'checkbox';
  aiRememberCheckbox.id = 'ss-ai-remember';
  rememberLbl.append(
    aiRememberCheckbox,
    document.createTextNode('记住配置到本机 localStorage'),
  );

  const aiClearKeyBtn = document.createElement('button');
  aiClearKeyBtn.type = 'button';
  aiClearKeyBtn.className = 'btn btn-subtle-danger';
  aiClearKeyBtn.textContent = '清除密钥';

  aiPersistRow.append(rememberLbl, aiClearKeyBtn);

  aiConfigInner.append(
    aiPresetRow,
    fBaseUrl.wrap,
    fModel.wrap,
    fApiKey.wrap,
    aiPersistRow,
  );
  aiConfigDetails.append(aiConfigSummary, aiConfigInner);

  aiBody.append(aiLocalHeading, aiLocalList, aiStreamSection, aiConfigDetails);

  const aiFoot = document.createElement('div');
  aiFoot.className = 'panel-footer';

  const aiAbortBtn = document.createElement('button');
  aiAbortBtn.type = 'button';
  aiAbortBtn.className = 'btn';
  aiAbortBtn.textContent = '中止生成';
  aiAbortBtn.disabled = true;

  const aiGenerateBtn = document.createElement('button');
  aiGenerateBtn.type = 'button';
  aiGenerateBtn.className = 'btn btn-primary';
  aiGenerateBtn.append(ICONS.sparkles(), document.createTextNode('生成 AI 洞察'));

  aiFoot.append(aiAbortBtn, aiGenerateBtn);
  aiModal.append(aiHead, aiBody, aiFoot);

  shell.append(
    ribbon,
    workspaceBody,
    sheetTabsBar,
    dropOverlay,
    mappingBackdrop,
    mappingDrawer,
    aiBackdrop,
    aiModal,
  );
  root.appendChild(shell);

  return {
    shell,
    presetSelect,
    importBtn,
    fileInput,
    replayBtn,
    togglePlayBtn,
    speedButtons,
    modeShowcaseBtn,
    modeInstantBtn,
    mappingBtn,
    aiBtn,
    exportWrap,
    exportBtn,
    exportMenu,
    exportXlsxBtn,
    exportPngBtn,
    exportHtmlBtn,
    statusPill,
    statusText,
    statusCounter,
    fxBar,
    fxCellRef,
    fxFormula,
    fxMeta,
    ingestBanner,
    ingestBannerBadge,
    ingestBannerText,
    ingestBannerCloseBtn,
    dropOverlay,
    stageShell,
    overlayHost,
    actPanels,
    kpiStrip,
    sheetTruncationBar,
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
    mappingBackdrop,
    mappingDrawer,
    mappingCloseBtn,
    mappingBadge,
    mappingPrimaryMetric: fPrimaryMetric.select,
    mappingSecondaryMetric: fSecondaryMetric.select,
    mappingPrimaryDim: fPrimaryDim.select,
    mappingSecondaryDim: fSecondaryDim.select,
    mappingApplyBtn,
    mappingResetBtn,
    aiBackdrop,
    aiModal,
    aiCloseBtn,
    aiLocalList,
    aiStreamSection,
    aiStreamOutput,
    aiStreamStatus,
    aiPresetButtons,
    aiBaseUrlInput: fBaseUrl.input,
    aiModelInput: fModel.input,
    aiApiKeyInput: fApiKey.input,
    aiRememberCheckbox,
    aiClearKeyBtn,
    aiGenerateBtn,
    aiAbortBtn,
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

export const MAX_SHEET_PREVIEW_ROWS = 200;

export interface SheetRenderSummary {
  shownRowCount: number;
  totalRowCount: number;
  isTruncated: boolean;
  visibleRowIndices: number[];
}

export function renderSheetTable(
  thead: HTMLTableSectionElement,
  tbody: HTMLTableSectionElement,
  table: DataTable,
  cleanedKeys: Set<string>,
  anomalyMap: Map<string, FlagAnomalyEvent>,
  highlightRowIndices?: Set<number>,
  scheduledCleanKeys?: Set<string>,
  filledRows?: Set<number>,
): SheetRenderSummary {
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const auditByCell = new Map<string, CleanAuditEntry>();
  for (const log of table.auditLogs) {
    if (log.rule === 'header_skip') {
      continue;
    }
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

  // Large-table DOM protection: render first 200 rows + all rows hit by CLEAN_CELL / FLAG_ANOMALY events
  const totalRowCount = table.rows.length;
  const isTruncated = totalRowCount > MAX_SHEET_PREVIEW_ROWS;
  let visibleRowIndices: number[];

  if (!isTruncated) {
    visibleRowIndices = Array.from({ length: totalRowCount }, (_, i) => i);
  } else {
    const indexSet = new Set<number>();
    for (let i = 0; i < MAX_SHEET_PREVIEW_ROWS; i++) {
      indexSet.add(i);
    }
    if (highlightRowIndices) {
      for (const idx of highlightRowIndices) {
        if (idx >= 0 && idx < totalRowCount) {
          indexSet.add(idx);
        }
      }
    }
    visibleRowIndices = Array.from(indexSet).sort((a, b) => a - b);
  }

  let prevRowIdx = -1;
  for (const rowIdx of visibleRowIndices) {
    if (prevRowIdx >= 0 && rowIdx > prevRowIdx + 1) {
      const skipped = rowIdx - prevRowIdx - 1;
      const gapTr = document.createElement('tr');
      gapTr.className = 'sheet-gap-row';
      const gapTd = document.createElement('td');
      gapTd.colSpan = table.columns.length + 1;
      gapTd.textContent = `… 已折叠中间 ${skipped.toLocaleString('en-US')} 行（全量 ${totalRowCount.toLocaleString('en-US')} 行已参与确定性计算） …`;
      gapTr.appendChild(gapTd);
      tbody.appendChild(gapTr);
    }

    const row = table.rows[rowIdx];
    const tr = document.createElement('tr');
    tr.setAttribute('data-row-index', String(rowIdx));

    const rowNumTd = document.createElement('td');
    rowNumTd.className = 'row-num-col';
    rowNumTd.textContent = String(rowIdx + 1);
    tr.appendChild(rowNumTd);

    const isRowFilled = filledRows ? filledRows.has(rowIdx) : true;

    for (const col of table.columns) {
      const td = document.createElement('td');
      const cellKey = `${rowIdx}:${col.key}`;
      td.setAttribute('data-cell', cellKey);
      td.setAttribute('data-col-key', col.key);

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
      const isPendingSwarmClean =
        audit !== undefined &&
        (!scheduledCleanKeys || scheduledCleanKeys.has(cellKey));
      const isCleaned =
        cleanedKeys.has(cellKey) || (audit !== undefined && !isPendingSwarmClean);
      const anomaly = anomalyMap.get(cellKey);

      populateCellContent(
        td,
        row[col.key],
        col,
        audit,
        isCleaned,
        anomaly,
        isRowFilled,
        false,
      );
      tr.appendChild(td);
    }

    tbody.appendChild(tr);
    prevRowIdx = rowIdx;
  }

  if (isTruncated && prevRowIdx < totalRowCount - 1) {
    const remaining = totalRowCount - 1 - prevRowIdx;
    const tailTr = document.createElement('tr');
    tailTr.className = 'sheet-gap-row';
    const tailTd = document.createElement('td');
    tailTd.colSpan = table.columns.length + 1;
    tailTd.textContent = `… 其余 ${remaining.toLocaleString('en-US')} 行已折叠以保持 60fps 流畅渲染，全量数据已参与汇总与图表计算 …`;
    tailTr.appendChild(tailTd);
    tbody.appendChild(tailTr);
  }

  return {
    shownRowCount: visibleRowIndices.length,
    totalRowCount,
    isTruncated,
    visibleRowIndices,
  };
}

export function populateCellContent(
  td: HTMLTableCellElement,
  cleanedValue: CellValue,
  col: ColumnMeta,
  audit: CleanAuditEntry | undefined,
  isCleaned: boolean,
  anomaly: FlagAnomalyEvent | undefined,
  isFilled = true,
  justFilled = false,
): void {
  td.innerHTML = '';
  td.classList.remove(
    'cell-dirty',
    'cell-cleaned',
    'cell-anomaly',
    'cell-unfilled',
    'cell-just-filled',
  );
  td.removeAttribute('title');

  if (!isFilled) {
    td.classList.add('cell-unfilled');
    const skeleton = document.createElement('span');
    skeleton.className = 'cell-skeleton';
    skeleton.setAttribute('aria-hidden', 'true');
    td.appendChild(skeleton);
    return;
  }

  if (justFilled) {
    td.classList.add('cell-just-filled');
  }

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
  container.classList.remove('is-count-1', 'is-count-2', 'is-count-3');
  if (charts.length === 1 || charts.length === 2 || charts.length === 3) {
    container.classList.add(`is-count-${charts.length}`);
  }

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
    waitingHint.setAttribute('aria-hidden', 'true');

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

export function showIngestBanner(
  dom: WorkspaceDom,
  tone: BannerTone,
  badge: string,
  message: string,
): void {
  dom.ingestBanner.classList.remove('is-info', 'is-warn', 'is-error');
  dom.ingestBanner.classList.add('is-open', `is-${tone}`);
  dom.ingestBannerBadge.textContent = badge;
  dom.ingestBannerText.textContent = message;
}

export function hideIngestBanner(dom: WorkspaceDom): void {
  dom.ingestBanner.classList.remove('is-open', 'is-info', 'is-warn', 'is-error');
}

export function setCustomPresetOption(
  select: HTMLSelectElement,
  sourceName: string | null,
): void {
  const existing = select.querySelector<HTMLOptionElement>(
    'option[value="__custom__"]',
  );
  if (!sourceName) {
    existing?.remove();
    return;
  }
  const opt = existing ?? document.createElement('option');
  opt.value = '__custom__';
  opt.textContent = `导入：${sourceName}`;
  if (!existing) {
    select.insertBefore(opt, select.firstChild);
  }
  select.value = '__custom__';
}

export function renderMappingDrawerOptions(
  dom: WorkspaceDom,
  table: DataTable,
  dashboard: DashboardSpec,
  activeOverrides: ProfileOverrides | null,
): void {
  const numericCols = table.columns.filter(
    (c) => c.type === 'currency' || c.type === 'number' || c.type === 'percent',
  );
  const dimCols = table.columns.filter(
    (c) => c.type === 'string' || c.type === 'date' || c.type === 'boolean',
  );
  const allDimCandidates = dimCols.length > 0 ? dimCols : table.columns;

  const resolved = dashboard.resolvedMapping ?? {};
  const isCustom = activeOverrides !== null;

  dom.mappingBadge.textContent = isCustom ? '已手动微调' : '自动推荐';
  dom.mappingBadge.classList.toggle('is-custom', isCustom);
  dom.mappingBtn.classList.toggle('is-active-override', isCustom);

  const fillSelect = (
    select: HTMLSelectElement,
    cols: ColumnMeta[],
    selectedValue: string,
    extraOptions: Array<{ value: string; label: string }> = [],
  ) => {
    select.innerHTML = '';
    for (const extra of extraOptions) {
      const opt = document.createElement('option');
      opt.value = extra.value;
      opt.textContent = extra.label;
      select.appendChild(opt);
    }
    for (const col of cols) {
      const opt = document.createElement('option');
      opt.value = col.key;
      opt.textContent = `${col.label}（${col.type}）`;
      select.appendChild(opt);
    }
    if (Array.from(select.options).some((o) => o.value === selectedValue)) {
      select.value = selectedValue;
    } else if (select.options.length > 0) {
      select.selectedIndex = 0;
    }
  };

  const pMetricVal =
    activeOverrides?.primaryMetricKey ?? resolved.primaryMetricKey ?? '';
  fillSelect(
    dom.mappingPrimaryMetric,
    numericCols,
    pMetricVal,
    numericCols.length === 0
      ? [{ value: '', label: '无可用数值列（按记录数统计）' }]
      : [{ value: '', label: '自动推荐主指标' }],
  );

  const sMetricVal =
    activeOverrides?.secondaryMetricKey === null
      ? '__none__'
      : activeOverrides?.secondaryMetricKey ??
        (resolved.secondaryMetricKey ?? '');
  fillSelect(dom.mappingSecondaryMetric, numericCols, sMetricVal, [
    { value: '', label: '自动推荐次指标' },
    { value: '__none__', label: '不使用次指标' },
  ]);

  const pDimVal =
    activeOverrides?.primaryDimensionKey ?? resolved.primaryDimensionKey ?? '';
  fillSelect(dom.mappingPrimaryDim, allDimCandidates, pDimVal, [
    { value: '', label: '自动推荐主维度' },
  ]);

  const sDimVal =
    activeOverrides?.secondaryDimensionKey === null
      ? '__none__'
      : activeOverrides?.secondaryDimensionKey ??
        (resolved.secondaryDimensionKey ?? '');
  fillSelect(dom.mappingSecondaryDim, allDimCandidates, sDimVal, [
    { value: '', label: '自动推荐次维度' },
    { value: '__none__', label: '不使用次维度' },
  ]);
}

export function renderLocalInsightsList(
  container: HTMLElement,
  insights: InsightItem[],
): void {
  container.innerHTML = '';
  for (const item of insights) {
    const card = document.createElement('article');
    card.className = `ai-insight-card is-${item.category}`;

    const title = document.createElement('h3');
    title.className = 'ai-insight-title';
    title.textContent = item.title;

    const detail = document.createElement('p');
    detail.className = 'ai-insight-detail';
    detail.textContent = item.detail;

    card.append(title, detail);
    container.appendChild(card);
  }
}


