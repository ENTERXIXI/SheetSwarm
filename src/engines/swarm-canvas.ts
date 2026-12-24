import type { DashboardAct, FillCellEvent, SwarmEvent } from '../core/types';

export type SwarmSpeed = 0.5 | 1 | 1.5 | 2;

export type SwarmPlayState = 'idle' | 'playing' | 'paused' | 'completed';

export interface SwarmStatus {
  state: SwarmPlayState;
  currentAct: DashboardAct;
  appliedCount: number;
  totalCount: number;
  speed: SwarmSpeed;
  activeLabel: string;
}

export interface ColumnWavePlan {
  columnKeys: string[];
  rowIndices: number[];
}

export interface SwarmCanvasOptions {
  host: HTMLElement;
  resolveTargetRect: (event: SwarmEvent) => DOMRect | null;
  resolveSecondaryRect?: (event: SwarmEvent) => DOMRect | null;
  resolveColumnWavePlan?: () => ColumnWavePlan | null;
  resolveCellRect?: (rowIndex: number, columnKey: string) => DOMRect | null;
  onCellReveal?: (rowIndex: number, columnKey: string) => void;
  /**
   * Called during DRAW_CHART progressive growth (`progress ∈ [0, 1]`).
   * Returns frontier points in `host` (overlay canvas) pixel coordinates.
   */
  onChartProgress?: (
    chartId: string,
    progress: number,
  ) => Array<{ x: number; y: number }> | null;
  onEventApply: (event: SwarmEvent) => void;
  onActChange?: (act: DashboardAct) => void;
  onStatusChange?: (status: SwarmStatus) => void;
  cursorCount?: number;
}

interface Point {
  x: number;
  y: number;
}

interface LocalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WorkerProfile {
  role: string;
  defaultColor: string;
}

interface SwarmCursor {
  id: number;
  baseRole: string;
  color: string;
  x: number;
  y: number;
  opacity: number;
  holdRemainingMs: number;
  taskId: string | null;
}

interface ActiveTask {
  event: SwarmEvent;
  cursorId: number;
  slotIndex: number;
  color: string;
  elapsed: number;
  duration: number;
  applied: boolean;
  initialized: boolean;
  startPt: Point;
  bezierP1: Point;
  bezierP2: Point;
  targetRect: LocalRect;
  secondaryRect: LocalRect | null;
  chartTargetPt: Point | null;
  chartCompletedProgress: boolean;
}

interface CellFlash {
  rect: LocalRect;
  color: string;
  elapsed: number;
  duration: number;
}

interface ColumnWaveWorker {
  colIdx: number;
  colKey: string;
  color: string;
  x: number;
  y: number;
  fromY: number;
  toY: number;
  opacity: number;
  lastRevealedRowPos: number;
  hasValidPos: boolean;
  targetVisible: boolean;
}

interface ColumnWaveState {
  columnKeys: string[];
  rowIndices: number[];
  rowIndexSet: Set<number>;
  workers: ColumnWaveWorker[];
  revealedCountsByRow: Map<number, number>;
  pendingEvents: FillCellEvent[];
  elapsedMs: number;
  maxWaveStep: number;
  needsRemeasure: boolean;
}

const WORKER_ROSTER: readonly WorkerProfile[] = [
  { role: '录入员 A', defaultColor: '#2563eb' },
  { role: '录入员 B', defaultColor: '#0ea5e9' },
  { role: '录入员 C', defaultColor: '#6366f1' },
  { role: '清洗校准', defaultColor: '#10b981' },
  { role: '公式引擎', defaultColor: '#2563eb' },
  { role: '异动哨兵', defaultColor: '#f97316' },
  { role: '图表画师 A', defaultColor: '#8b5cf6' },
  { role: '图表画师 B', defaultColor: '#06b6d4' },
];

const WAVE_COLUMN_COLORS: readonly string[] = [
  '#2563eb',
  '#0ea5e9',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
];

const MAX_FRAME_DT_MS = 50;
const STAGGER_INTERVAL_MS = 105;
const CURSOR_HOLD_BEFORE_FADE_MS = 100;
const CURSOR_FADE_OUT_MS = 200;
const CURSOR_FADE_IN_MS = 95;
const WAVE_STEP_MS = 85;
const WAVE_COL_STAGGER_ROWS = 2;
const WAVE_CELL_FLASH_MS = 180;
const DRAW_CHART_DEFAULT_MS = 1150;

function easeInOutCubic(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return 1 - Math.pow(1 - clamped, 3);
}

function cubicBezier(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  t: number,
): Point {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

function makeBezierControls(
  start: Point,
  end: Point,
  curveDir: number,
): { p1: Point; p2: Point } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  const spread = Math.min(dist * 0.22, 84);
  const angle = Math.atan2(dy, dx) + Math.PI / 2;
  return {
    p1: {
      x: start.x + dx * 0.33 + Math.cos(angle) * spread * curveDir,
      y: start.y + dy * 0.33 + Math.sin(angle) * spread * curveDir,
    },
    p2: {
      x: start.x + dx * 0.72 - Math.cos(angle) * spread * 0.45 * curveDir,
      y: start.y + dy * 0.72 - Math.sin(angle) * spread * 0.45 * curveDir,
    },
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) {
    return `rgba(37, 99, 235, ${alpha})`;
  }
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Draw a compact, razor-sharp 11.5px × 8.8px trail-free triangular micro-pointer
 * with a crisp 1.2px pure white stroke and subtle elevation shadow.
 */
function drawMicroPointer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  opacity: number,
): void {
  if (opacity <= 0.01) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(x, y);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 11.5);
  ctx.lineTo(3.1, 8.6);
  ctx.lineTo(8.8, 8.6);
  ctx.closePath();

  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
  ctx.shadowBlur = 3.5;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.restore();
}

export class SwarmCanvasEngine {
  private readonly host: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly options: SwarmCanvasOptions;

  private cursors: SwarmCursor[] = [];
  private activeTasks: ActiveTask[] = [];
  private columnWave: ColumnWaveState | null = null;
  private cellFlashes: CellFlash[] = [];
  private events: SwarmEvent[] = [];
  private appliedIds = new Set<string>();
  private eventCursor = 0;

  private width = 0;
  private height = 0;
  private dpr = 1;

  private playState: SwarmPlayState = 'idle';
  private currentAct: DashboardAct = 1;
  private speed: SwarmSpeed = 1;
  private activeLabel = '就绪 · 等待协同调度';

  private rafId: number | null = null;
  private finishTimer: number | null = null;
  private lastFrameTime = 0;
  private pausedByVisibility = false;
  private reducedMotion = false;
  private destroyed = false;

  private resizeObserver: ResizeObserver | null = null;
  private readonly onVisibilityChangeBound: () => void;
  private readonly onWindowResizeBound: () => void;

  constructor(options: SwarmCanvasOptions) {
    this.options = options;
    this.host = options.host;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'swarm-overlay-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.host.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context for SwarmCanvasEngine');
    }
    this.ctx = ctx;

    this.reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.syncSize();
    this.initCursors();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.syncSize();
      });
      this.resizeObserver.observe(this.host);
    }

    this.onVisibilityChangeBound = () => this.handleVisibilityChange();
    this.onWindowResizeBound = () => this.syncSize();
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    window.addEventListener('resize', this.onWindowResizeBound, { passive: true });
  }

  public load(events: SwarmEvent[]): void {
    this.clearFinishTimer();
    this.stopLoop();
    this.events = [...events];
    this.appliedIds.clear();
    this.eventCursor = 0;
    this.activeTasks = [];
    this.columnWave = null;
    this.cellFlashes = [];
    this.playState = 'idle';
    this.currentAct = this.events[0]?.act ?? 1;
    this.activeLabel = `已载入 ${this.events.length} 项协同任务`;
    this.resetCursorsHidden();
    this.clearCanvas();
    this.emitStatus();
  }

  public isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public play(): void {
    if (this.destroyed || this.events.length === 0) {
      return;
    }
    if (this.reducedMotion) {
      this.instantFinish();
      return;
    }
    if (this.playState === 'completed') {
      this.replay();
      return;
    }
    this.playState = 'playing';
    this.pausedByVisibility = false;
    if (this.activeTasks.length === 0 && !this.columnWave) {
      this.scheduleAvailableTasks();
    }
    this.startLoop();
    this.emitStatus();
  }

  public pause(): void {
    if (this.playState !== 'playing') {
      return;
    }
    this.playState = 'paused';
    this.stopLoop();
    this.emitStatus();
  }

  public resume(): void {
    if (this.destroyed || this.playState !== 'paused') {
      return;
    }
    this.playState = 'playing';
    this.pausedByVisibility = false;
    this.startLoop();
    this.emitStatus();
  }

  public replay(): void {
    this.clearFinishTimer();
    if (this.destroyed || this.events.length === 0) {
      return;
    }
    this.stopLoop();
    this.appliedIds.clear();
    this.eventCursor = 0;
    this.activeTasks = [];
    this.columnWave = null;
    this.cellFlashes = [];
    this.currentAct = 1;
    this.options.onActChange?.(1);
    this.resetCursorsHidden();
    this.playState = 'playing';
    this.pausedByVisibility = false;

    if (this.reducedMotion) {
      this.instantFinish();
      return;
    }

    this.scheduleAvailableTasks();
    this.startLoop();
    this.emitStatus();
  }

  public setSpeed(speed: SwarmSpeed): void {
    this.speed = speed;
    this.emitStatus();
  }

  public jumpToAct(act: DashboardAct): void {
    this.clearFinishTimer();
    if (this.destroyed) {
      return;
    }
    this.currentAct = act;
    this.options.onActChange?.(act);
    this.activeTasks = [];
    this.columnWave = null;
    this.cellFlashes = [];
    this.resetCursorsHidden();
    this.clearCanvas();

    // Ensure all events in earlier acts are deterministically applied
    for (const evt of this.events) {
      const evtAct = evt.act ?? 1;
      if (evtAct < act && !this.appliedIds.has(evt.id)) {
        this.appliedIds.add(evt.id);
        this.options.onEventApply(evt);
      }
    }

    // If completed or reduced motion, ensure target act events are applied too
    if (this.playState === 'completed' || this.reducedMotion) {
      for (const evt of this.events) {
        const evtAct = evt.act ?? 1;
        if (evtAct <= act && !this.appliedIds.has(evt.id)) {
          this.appliedIds.add(evt.id);
          this.options.onEventApply(evt);
        }
      }
      this.emitStatus();
      return;
    }

    const nextIdx = this.events.findIndex(
      (evt) => (evt.act ?? 1) >= act && !this.appliedIds.has(evt.id),
    );
    if (nextIdx === -1) {
      this.completePlayback();
      return;
    }

    this.eventCursor = nextIdx;
    if (this.playState === 'playing') {
      this.scheduleAvailableTasks();
    } else {
      this.emitStatus();
    }
  }

  public instantFinish(): void {
    this.clearFinishTimer();
    if (this.destroyed) {
      return;
    }
    this.stopLoop();
    this.activeTasks = [];
    this.columnWave = null;
    this.cellFlashes = [];
    for (const evt of this.events) {
      if (!this.appliedIds.has(evt.id)) {
        this.appliedIds.add(evt.id);
        this.options.onEventApply(evt);
      }
    }
    this.eventCursor = this.events.length;
    this.playState = 'completed';
    this.activeLabel = `极速完成 · ${this.events.length}/${this.events.length} 项任务已就绪`;
    this.resetCursorsHidden();
    this.clearCanvas();
    this.emitStatus();
  }

  public destroy(): void {
    this.clearFinishTimer();
    this.destroyed = true;
    this.stopLoop();
    this.columnWave = null;
    this.cellFlashes = [];
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    window.removeEventListener('resize', this.onWindowResizeBound);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.canvas.remove();
  }

  private syncSize(): void {
    const rect = this.host.getBoundingClientRect();
    const w = Math.max(Math.floor(rect.width), 1);
    const h = Math.max(Math.floor(rect.height), 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (w === this.width && h === this.height && dpr === this.dpr) {
      return;
    }
    this.width = w;
    this.height = h;
    this.dpr = dpr;

    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.columnWave) {
      this.columnWave.needsRemeasure = true;
    }
  }

  private initCursors(): void {
    this.cursors = WORKER_ROSTER.map((profile, id) => ({
      id,
      baseRole: profile.role,
      color: profile.defaultColor,
      x: 40,
      y: 40,
      opacity: 0,
      holdRemainingMs: 0,
      taskId: null,
    }));
  }

  private resetCursorsHidden(): void {
    for (let i = 0; i < this.cursors.length; i++) {
      const c = this.cursors[i];
      c.color = WORKER_ROSTER[i].defaultColor;
      c.opacity = 0;
      c.holdRemainingMs = 0;
      c.taskId = null;
    }
  }

  private toLocalRect(raw: DOMRect | null): LocalRect | null {
    if (!raw || raw.width <= 0 || raw.height <= 0) {
      return null;
    }
    const hostRect = this.host.getBoundingClientRect();
    return {
      x: raw.left - hostRect.left,
      y: raw.top - hostRect.top,
      width: raw.width,
      height: raw.height,
    };
  }

  private resolveTargetLocalRect(event: SwarmEvent): LocalRect {
    const local = this.toLocalRect(this.options.resolveTargetRect(event));
    if (local) {
      return local;
    }
    const w = Math.max(this.width, 320);
    const h = Math.max(this.height, 260);
    const fallbackW = Math.max(w * 0.28, 120);
    const fallbackH = Math.max(h * 0.16, 44);
    return {
      x: (w - fallbackW) * 0.5,
      y: (h - fallbackH) * 0.42,
      width: fallbackW,
      height: fallbackH,
    };
  }

  private getConcurrencyLimit(type: SwarmEvent['type']): number {
    const isMobile = this.width < 768;
    switch (type) {
      case 'FILL_CELL':
        return isMobile ? 2 : 3;
      case 'CLEAN_CELL':
        return isMobile ? 1 : 2;
      case 'CALC_METRIC':
      case 'FLAG_ANOMALY':
        return 1;
      case 'DRAW_CHART':
        return isMobile ? 1 : 2;
    }
  }

  private pickWorkerSlotForEvent(
    evt: SwarmEvent,
  ): { cursorId: number; color: string; slotIndex: number } {
    const busyIds = new Set(this.activeTasks.map((t) => t.cursorId));
    const pickFirstFree = (candidates: number[]): number => {
      for (const id of candidates) {
        if (!busyIds.has(id)) {
          return id;
        }
      }
      return candidates[0];
    };

    switch (evt.type) {
      case 'FILL_CELL': {
        const id = pickFirstFree([0, 1, 2]);
        return {
          cursorId: id,
          color: evt.cursorColor ?? WORKER_ROSTER[id].defaultColor,
          slotIndex: id,
        };
      }
      case 'CLEAN_CELL': {
        const id = pickFirstFree([3, 1]);
        return {
          cursorId: id,
          color: evt.cursorColor ?? '#10b981',
          slotIndex: id === 3 ? 0 : 1,
        };
      }
      case 'CALC_METRIC':
        return {
          cursorId: 4,
          color: evt.cursorColor ?? '#2563eb',
          slotIndex: 0,
        };
      case 'FLAG_ANOMALY':
        return {
          cursorId: 5,
          color: evt.cursorColor ?? '#f97316',
          slotIndex: 0,
        };
      case 'DRAW_CHART': {
        const id = pickFirstFree([6, 7]);
        return {
          cursorId: id,
          color: evt.cursorColor ?? WORKER_ROSTER[id].defaultColor,
          slotIndex: id === 6 ? 0 : 1,
        };
      }
    }
  }

  private defaultDurationForEvent(evt: SwarmEvent): number {
    if (evt.type === 'DRAW_CHART') {
      return Math.max(evt.durationMs ?? DRAW_CHART_DEFAULT_MS, DRAW_CHART_DEFAULT_MS);
    }
    if (evt.durationMs !== undefined) {
      return evt.durationMs;
    }
    switch (evt.type) {
      case 'FILL_CELL':
        return 380;
      case 'CLEAN_CELL':
        return 620;
      case 'CALC_METRIC':
      case 'FLAG_ANOMALY':
        return 760;
    }
  }

  private tryStartColumnWave(headAct: DashboardAct): boolean {
    if (!this.options.resolveColumnWavePlan) {
      return false;
    }

    const batch: FillCellEvent[] = [];
    let scan = this.eventCursor;
    while (scan < this.events.length) {
      const evt = this.events[scan];
      if (this.appliedIds.has(evt.id)) {
        scan++;
        continue;
      }
      if ((evt.act ?? 1) !== headAct || evt.type !== 'FILL_CELL') {
        break;
      }
      if (evt.revealAllRemaining) {
        break;
      }
      batch.push(evt);
      scan++;
    }

    if (batch.length === 0) {
      return false;
    }

    const plan = this.options.resolveColumnWavePlan();
    if (!plan || plan.columnKeys.length === 0 || plan.rowIndices.length === 0) {
      return false;
    }

    const maxCols = this.width < 768 ? 3 : 7;
    const columnKeys = plan.columnKeys.slice(0, maxCols);
    const rowIndices = [...plan.rowIndices];
    const rowIndexSet = new Set(rowIndices);

    const workers: ColumnWaveWorker[] = columnKeys.map((colKey, colIdx) => ({
      colIdx,
      colKey,
      color: WAVE_COLUMN_COLORS[colIdx % WAVE_COLUMN_COLORS.length],
      x: 0,
      y: 0,
      fromY: 0,
      toY: 0,
      opacity: 0,
      lastRevealedRowPos: -1,
      hasValidPos: false,
      targetVisible: false,
    }));

    const maxWaveStep =
      rowIndices.length - 1 + (columnKeys.length - 1) * WAVE_COL_STAGGER_ROWS;

    this.columnWave = {
      columnKeys,
      rowIndices,
      rowIndexSet,
      workers,
      revealedCountsByRow: new Map<number, number>(),
      pendingEvents: batch,
      elapsedMs: 0,
      maxWaveStep,
      needsRemeasure: false,
    };

    this.eventCursor = scan;
    this.activeLabel =
      batch[0]?.label ?? `多列协同写入 · ${columnKeys.length} 列波浪录入中`;
    this.emitStatus();
    return true;
  }

  private updateColumnWave(dt: number): void {
    const wave = this.columnWave;
    if (!wave) {
      return;
    }

    wave.elapsedMs += dt;
    const rawStep = wave.elapsedMs / WAVE_STEP_MS;
    const totalRows = wave.rowIndices.length;
    const totalCols = wave.columnKeys.length;
    const shouldRemeasure = wave.needsRemeasure;
    wave.needsRemeasure = false;
    let anyVisible = false;

    for (const worker of wave.workers) {
      const localFloat = rawStep - worker.colIdx * WAVE_COL_STAGGER_ROWS;
      if (localFloat < 0) {
        worker.opacity = 0;
        continue;
      }

      const targetRowPos = Math.min(totalRows - 1, Math.floor(localFloat));
      if (targetRowPos > worker.lastRevealedRowPos) {
        for (let pos = worker.lastRevealedRowPos + 1; pos <= targetRowPos; pos++) {
          const rowIdx = wave.rowIndices[pos];
          const rect = this.toLocalRect(
            this.options.resolveCellRect?.(rowIdx, worker.colKey) ?? null,
          );
          if (rect) {
            const centerX = rect.x + rect.width * 0.5;
            const centerY = rect.y + rect.height * 0.5;
            if (!worker.hasValidPos) {
              worker.x = centerX;
              worker.fromY = Math.max(rect.y - 6, 4);
              worker.y = worker.fromY;
              worker.toY = centerY;
              worker.hasValidPos = true;
            } else {
              worker.x = centerX;
              worker.fromY = worker.y;
              worker.toY = centerY;
            }
            worker.targetVisible = true;
            this.cellFlashes.push({
              rect,
              color: worker.color,
              elapsed: 0,
              duration: WAVE_CELL_FLASH_MS,
            });
          } else {
            worker.targetVisible = false;
          }
          this.options.onCellReveal?.(rowIdx, worker.colKey);
          wave.revealedCountsByRow.set(
            rowIdx,
            (wave.revealedCountsByRow.get(rowIdx) ?? 0) + 1,
          );
        }
        worker.lastRevealedRowPos = targetRowPos;
      } else if (
        shouldRemeasure &&
        localFloat < totalRows &&
        worker.lastRevealedRowPos >= 0
      ) {
        const activeRowIdx = wave.rowIndices[worker.lastRevealedRowPos];
        const liveRect = this.toLocalRect(
          this.options.resolveCellRect?.(activeRowIdx, worker.colKey) ?? null,
        );
        if (liveRect) {
          worker.x = liveRect.x + liveRect.width * 0.5;
          worker.toY = liveRect.y + liveRect.height * 0.5;
          if (!worker.hasValidPos) {
            worker.fromY = Math.max(liveRect.y - 6, 4);
            worker.y = worker.fromY;
            worker.hasValidPos = true;
          }
          worker.targetVisible = true;
        } else {
          worker.targetVisible = false;
        }
      }

      if (localFloat < totalRows) {
        if (worker.hasValidPos && worker.targetVisible) {
          const frac = localFloat - Math.floor(localFloat);
          const eased = easeOutCubic(Math.min(frac * 1.45, 1));
          worker.y = worker.fromY + (worker.toY - worker.fromY) * eased;
          worker.opacity = Math.min(1, worker.opacity + dt / 75);
          anyVisible = true;
        } else {
          worker.opacity = Math.max(0, worker.opacity - dt / 120);
          if (worker.hasValidPos && worker.opacity > 0.01) {
            anyVisible = true;
          }
        }
      } else {
        if (worker.hasValidPos) {
          worker.y = worker.toY;
        }
        worker.opacity = Math.max(0, worker.opacity - dt / 150);
        if (worker.hasValidPos && worker.opacity > 0.01) {
          anyVisible = true;
        }
      }
    }

    // Check which FILL_CELL events have all of their in-wave target rows revealed across all wave columns
    for (const evt of wave.pendingEvents) {
      if (this.appliedIds.has(evt.id)) {
        continue;
      }
      const targetRows =
        evt.rowIndices && evt.rowIndices.length > 0
          ? evt.rowIndices
          : [evt.rowIndex];
      const hasWaveRow = targetRows.some((rIdx) => wave.rowIndexSet.has(rIdx));
      if (!hasWaveRow) {
        continue;
      }
      const allCovered = targetRows.every(
        (rIdx) =>
          !wave.rowIndexSet.has(rIdx) ||
          (wave.revealedCountsByRow.get(rIdx) ?? 0) >= totalCols,
      );
      if (allCovered) {
        this.appliedIds.add(evt.id);
        this.activeLabel = evt.label ?? this.describeEvent(evt);
        this.options.onEventApply(evt);
        this.emitStatus();
      }
    }

    const allRowsRevealed = wave.workers.every(
      (w) => w.lastRevealedRowPos >= totalRows - 1,
    );
    if (allRowsRevealed && (!anyVisible || rawStep >= wave.maxWaveStep + 2.2)) {
      for (const evt of wave.pendingEvents) {
        if (!this.appliedIds.has(evt.id)) {
          this.appliedIds.add(evt.id);
          this.activeLabel = evt.label ?? this.describeEvent(evt);
          this.options.onEventApply(evt);
        }
      }
      this.columnWave = null;
      this.emitStatus();
      if (this.playState === 'playing') {
        this.scheduleAvailableTasks();
      }
    }
  }

  private scheduleAvailableTasks(): void {
    if (this.columnWave) {
      return;
    }

    while (
      this.eventCursor < this.events.length &&
      this.appliedIds.has(this.events[this.eventCursor].id)
    ) {
      this.eventCursor++;
    }

    if (this.eventCursor >= this.events.length) {
      if (this.activeTasks.length === 0) {
        this.completePlayback();
      }
      return;
    }

    const headEvt = this.events[this.eventCursor];
    const headAct = headEvt.act ?? 1;
    const headType = headEvt.type;

    // Strictly drain previous stage/act before entering next stage/act
    if (this.activeTasks.length > 0) {
      const activeEvt = this.activeTasks[0].event;
      const activeAct = activeEvt.act ?? 1;
      if (activeAct !== headAct || activeEvt.type !== headType) {
        return;
      }
      if (headType === 'FILL_CELL' && headEvt.revealAllRemaining) {
        return;
      }
      if (activeEvt.type === 'FILL_CELL' && activeEvt.revealAllRemaining) {
        return;
      }
    } else if (headAct !== this.currentAct) {
      this.currentAct = headAct;
      this.options.onActChange?.(headAct);
    }

    this.syncSize();

    // Act 1 diagonal column-wave takeover for normal FILL_CELL phase
    if (
      headType === 'FILL_CELL' &&
      !headEvt.revealAllRemaining &&
      this.activeTasks.length === 0
    ) {
      if (this.tryStartColumnWave(headAct)) {
        return;
      }
    }

    const limit = this.getConcurrencyLimit(headType);

    while (
      this.activeTasks.length < limit &&
      this.eventCursor < this.events.length
    ) {
      const cand = this.events[this.eventCursor];
      if (this.appliedIds.has(cand.id)) {
        this.eventCursor++;
        continue;
      }
      if ((cand.act ?? 1) !== headAct || cand.type !== headType) {
        break;
      }
      if (
        cand.type === 'FILL_CELL' &&
        cand.revealAllRemaining &&
        this.activeTasks.length > 0
      ) {
        break;
      }

      this.eventCursor++;

      // Stagger simultaneous launches in the same phase so multi-worker motion looks organic
      let minRecentElapsed = Infinity;
      for (const t of this.activeTasks) {
        if (t.elapsed < minRecentElapsed) {
          minRecentElapsed = t.elapsed;
        }
      }
      const initialDelay =
        this.activeTasks.length > 0 && minRecentElapsed < STAGGER_INTERVAL_MS
          ? -(STAGGER_INTERVAL_MS - minRecentElapsed)
          : 0;

      const worker = this.pickWorkerSlotForEvent(cand);
      const cursor = this.cursors[worker.cursorId];
      cursor.taskId = cand.id;
      cursor.holdRemainingMs = 0;

      const task: ActiveTask = {
        event: cand,
        cursorId: worker.cursorId,
        slotIndex: worker.slotIndex,
        color: worker.color,
        elapsed: initialDelay,
        duration: this.defaultDurationForEvent(cand),
        applied: false,
        initialized: false,
        startPt: { x: cursor.x, y: cursor.y },
        bezierP1: { x: cursor.x, y: cursor.y },
        bezierP2: { x: cursor.x, y: cursor.y },
        targetRect: { x: 0, y: 0, width: 0, height: 0 },
        secondaryRect: null,
        chartTargetPt: null,
        chartCompletedProgress: false,
      };

      if (initialDelay === 0) {
        this.initializeTaskGeometry(task);
      }

      this.activeTasks.push(task);
      this.activeLabel = cand.label ?? this.describeEvent(cand);

      if (cand.type === 'FILL_CELL' && cand.revealAllRemaining) {
        break;
      }
    }

    this.emitStatus();
  }

  private getActionEntryPoint(
    event: SwarmEvent,
    targetRect: LocalRect,
    secondaryRect: LocalRect | null,
  ): Point {
    if (event.type === 'CALC_METRIC' && secondaryRect) {
      return {
        x: secondaryRect.x + secondaryRect.width * 0.5,
        y: secondaryRect.y + Math.min(10, secondaryRect.height * 0.25),
      };
    }
    if (event.type === 'DRAW_CHART') {
      return {
        x: targetRect.x + Math.min(28, targetRect.width * 0.2),
        y: targetRect.y + Math.min(44, targetRect.height * 0.28),
      };
    }
    if (event.type === 'FILL_CELL') {
      return {
        x: targetRect.x + Math.min(targetRect.width * 0.45, 42),
        y: targetRect.y + targetRect.height * 0.5,
      };
    }
    return {
      x: targetRect.x + targetRect.width * 0.5,
      y: targetRect.y + targetRect.height * 0.5,
    };
  }

  private initializeTaskGeometry(task: ActiveTask): void {
    if (task.initialized) {
      return;
    }
    task.initialized = true;
    this.syncSize();

    const evt = task.event;
    const targetRect = this.resolveTargetLocalRect(evt);
    const secondaryRect =
      evt.type === 'CALC_METRIC' && this.options.resolveSecondaryRect
        ? this.toLocalRect(this.options.resolveSecondaryRect(evt))
        : null;

    task.targetRect = targetRect;
    task.secondaryRect = secondaryRect;

    const cursor = this.cursors[task.cursorId];
    const dest = this.getActionEntryPoint(evt, targetRect, secondaryRect);

    // If cursor was hidden, spawn gracefully nearby instead of flying from stale corner
    if (cursor.opacity <= 0.05) {
      const offsetX = task.slotIndex % 2 === 0 ? -56 : 56;
      const offsetY = evt.type === 'DRAW_CHART' ? -32 : -40;
      cursor.x = Math.min(Math.max(dest.x + offsetX, 14), Math.max(this.width - 14, 14));
      cursor.y = Math.min(Math.max(dest.y + offsetY, 14), Math.max(this.height - 14, 14));
    }

    cursor.color = task.color;
    cursor.taskId = evt.id;
    cursor.holdRemainingMs = 0;

    task.startPt = { x: cursor.x, y: cursor.y };
    const controls = makeBezierControls(
      task.startPt,
      dest,
      task.slotIndex % 2 === 0 ? 1 : -1,
    );
    task.bezierP1 = controls.p1;
    task.bezierP2 = controls.p2;
  }

  private describeEvent(evt: SwarmEvent): string {
    switch (evt.type) {
      case 'FILL_CELL':
        return evt.revealAllRemaining
          ? '批量补齐明细数据'
          : `录入第 ${evt.rowIndex + 1} 行数据`;
      case 'CLEAN_CELL':
        return `清洗单元格 (${evt.rowIndex + 1}, ${evt.columnKey})`;
      case 'CALC_METRIC':
        return `汇总指标 ${evt.label}`;
      case 'DRAW_CHART':
        return `绘制图表 ${evt.title}`;
      case 'FLAG_ANOMALY':
        return `标记异动 (${evt.rowIndex + 1}, ${evt.columnKey})`;
    }
  }

  private completePlayback(): void {
    this.clearFinishTimer();
    this.activeTasks = [];
    this.columnWave = null;
    this.playState = 'completed';
    this.activeLabel = `施工完成 · 协同代理已完成全部 ${this.events.length} 项任务`;
    for (const c of this.cursors) {
      c.taskId = null;
      if (c.opacity > 0) {
        c.holdRemainingMs = 60;
      }
    }
    this.emitStatus();
    // Allow brief fade-out to opacity = 0 before stopping loop cleanly
    this.finishTimer = window.setTimeout(() => {
      this.finishTimer = null;
      if (this.playState === 'completed' && !this.destroyed) {
        this.resetCursorsHidden();
        this.cellFlashes = [];
        this.stopLoop();
        this.clearCanvas();
      }
    }, Math.ceil(380 / this.speed));
  }

  private clearFinishTimer(): void {
    if (this.finishTimer !== null) {
      window.clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed) {
      return;
    }
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      if (this.destroyed || this.playState === 'paused' || this.playState === 'idle') {
        this.rafId = null;
        return;
      }

      const rawDt = now - this.lastFrameTime;
      this.lastFrameTime = now;
      const dt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DT_MS) * this.speed;

      this.update(dt);
      this.render();

      if (this.rafId !== null) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private handleVisibilityChange(): void {
    if (document.hidden) {
      if (this.playState === 'playing') {
        this.pausedByVisibility = true;
        this.stopLoop();
      }
    } else if (this.pausedByVisibility && this.playState === 'playing') {
      this.pausedByVisibility = false;
      this.startLoop();
    }
  }

  private applyThresholdForEvent(type: SwarmEvent['type'], hasSecondary: boolean): number {
    switch (type) {
      case 'FILL_CELL':
        return 0.56;
      case 'CLEAN_CELL':
      case 'FLAG_ANOMALY':
        return 0.58;
      case 'CALC_METRIC':
        return hasSecondary ? 0.8 : 0.62;
      case 'DRAW_CHART':
        return 0.92;
    }
  }

  private updateTaskCursorPosition(task: ActiveTask, t: number, dt: number): void {
    const cursor = this.cursors[task.cursorId];
    const evt = task.event;
    const rect = task.targetRect;
    const sec = task.secondaryRect;

    if (evt.type === 'DRAW_CHART') {
      const entryPt = this.getActionEntryPoint(evt, rect, sec);

      if (t < 0.12) {
        cursor.opacity = Math.min(1, cursor.opacity + dt / CURSOR_FADE_IN_MS);
        const p = easeInOutCubic(t / 0.12);
        const pos = cubicBezier(task.startPt, task.bezierP1, task.bezierP2, entryPt, p);
        cursor.x = pos.x;
        cursor.y = pos.y;
      } else if (t < 0.92) {
        cursor.opacity = Math.min(1, cursor.opacity + dt / CURSOR_FADE_IN_MS);
        const growth = Math.min(0.999, Math.max(0, (t - 0.12) / 0.8));
        const frontierPts = this.options.onChartProgress?.(evt.chartId, growth);
        if (frontierPts && frontierPts.length > 0) {
          const primary = frontierPts[0];
          if (Number.isFinite(primary.x) && Number.isFinite(primary.y)) {
            task.chartTargetPt = {
              x: Math.min(Math.max(primary.x, 6), Math.max(this.width - 6, 6)),
              y: Math.min(Math.max(primary.y, 6), Math.max(this.height - 6, 6)),
            };
          }
        } else if (!this.options.onChartProgress) {
          task.chartTargetPt = {
            x: rect.x + 16 + Math.max(rect.width - 32, 24) * growth,
            y: rect.y + rect.height * 0.52,
          };
        }

        if (task.chartTargetPt) {
          const followAlpha = 1 - Math.exp(-Math.max(dt, 1) / 42);
          cursor.x += (task.chartTargetPt.x - cursor.x) * followAlpha;
          cursor.y += (task.chartTargetPt.y - cursor.y) * followAlpha;
        }
      } else {
        if (!task.chartCompletedProgress) {
          task.chartCompletedProgress = true;
          this.options.onChartProgress?.(evt.chartId, 1);
        }
        const fadeT = (t - 0.92) / 0.08;
        cursor.opacity = Math.max(0, 1 - fadeT);
      }
      return;
    }

    cursor.opacity = Math.min(1, cursor.opacity + dt / CURSOR_FADE_IN_MS);

    if (evt.type === 'CALC_METRIC' && sec) {
      const colTop: Point = {
        x: sec.x + sec.width * 0.5,
        y: sec.y + Math.min(10, sec.height * 0.25),
      };
      const colBottom: Point = {
        x: sec.x + sec.width * 0.5,
        y: sec.y + Math.max(sec.height - 8, 14),
      };
      const kpiCenter: Point = {
        x: rect.x + rect.width * 0.5,
        y: rect.y + rect.height * 0.5,
      };

      if (t < 0.2) {
        const p = easeInOutCubic(t / 0.2);
        const pos = cubicBezier(task.startPt, task.bezierP1, task.bezierP2, colTop, p);
        cursor.x = pos.x;
        cursor.y = pos.y;
      } else if (t < 0.56) {
        const dragT = easeInOutCubic((t - 0.2) / 0.36);
        cursor.x = colTop.x;
        cursor.y = colTop.y + (colBottom.y - colTop.y) * dragT;
      } else if (t < 0.82) {
        const p = easeInOutCubic((t - 0.56) / 0.26);
        const hopCtrl = makeBezierControls(colBottom, kpiCenter, -1);
        const pos = cubicBezier(colBottom, hopCtrl.p1, hopCtrl.p2, kpiCenter, p);
        cursor.x = pos.x;
        cursor.y = pos.y;
      } else {
        cursor.x = kpiCenter.x;
        cursor.y = kpiCenter.y;
      }
    } else {
      const dest = this.getActionEntryPoint(evt, rect, sec);
      const flightEnd = 0.52;
      if (t < flightEnd) {
        const p = easeInOutCubic(t / flightEnd);
        const pos = cubicBezier(task.startPt, task.bezierP1, task.bezierP2, dest, p);
        cursor.x = pos.x;
        cursor.y = pos.y;
      } else {
        cursor.x = dest.x;
        cursor.y = dest.y;
      }
    }
  }

  private update(dt: number): void {
    // 1. Advance fading cell flash overlays
    for (let i = this.cellFlashes.length - 1; i >= 0; i--) {
      const flash = this.cellFlashes[i];
      flash.elapsed += dt;
      if (flash.elapsed >= flash.duration) {
        this.cellFlashes.splice(i, 1);
      }
    }

    // 2. Advance Act 1 diagonal column-wave if active
    if (this.columnWave) {
      this.updateColumnWave(dt);
    }

    // 3. Advance active tasks
    const completedIndices: number[] = [];

    for (let i = 0; i < this.activeTasks.length; i++) {
      const task = this.activeTasks[i];
      task.elapsed += dt;
      if (task.elapsed < 0) {
        continue;
      }
      if (!task.initialized) {
        this.initializeTaskGeometry(task);
      }

      const t = Math.min(Math.max(task.elapsed / task.duration, 0), 1);
      this.updateTaskCursorPosition(task, t, dt);

      const applyThreshold = this.applyThresholdForEvent(
        task.event.type,
        task.secondaryRect !== null,
      );
      if (!task.applied && t >= applyThreshold) {
        task.applied = true;
        if (!this.appliedIds.has(task.event.id)) {
          this.appliedIds.add(task.event.id);
          this.options.onEventApply(task.event);
          this.emitStatus();
        }
      }

      if (t >= 1) {
        completedIndices.push(i);
      }
    }

    // Release finished tasks in reverse index order
    for (let i = completedIndices.length - 1; i >= 0; i--) {
      const idx = completedIndices[i];
      const [finished] = this.activeTasks.splice(idx, 1);
      const cursor = this.cursors[finished.cursorId];
      if (cursor && cursor.taskId === finished.event.id) {
        cursor.taskId = null;
        cursor.holdRemainingMs =
          finished.event.type === 'DRAW_CHART' ? 0 : CURSOR_HOLD_BEFORE_FADE_MS;
      }
    }

    // Advance scheduler if playing
    if (
      this.playState === 'playing' &&
      !this.columnWave &&
      (completedIndices.length > 0 || this.activeTasks.length === 0)
    ) {
      this.scheduleAvailableTasks();
    }

    // Smoothly fade out unassigned cursors without any ambient wandering
    for (const c of this.cursors) {
      if (c.taskId !== null) {
        continue;
      }
      if (c.holdRemainingMs > 0) {
        c.holdRemainingMs = Math.max(0, c.holdRemainingMs - dt);
        continue;
      }
      if (c.opacity > 0) {
        c.opacity = Math.max(0, c.opacity - dt / CURSOR_FADE_OUT_MS);
      }
    }
  }

  private renderTaskVisuals(ctx: CanvasRenderingContext2D, task: ActiveTask): void {
    const t = Math.min(Math.max(task.elapsed / task.duration, 0), 1);
    const rect = task.targetRect;
    const evt = task.event;

    if (evt.type === 'FILL_CELL') {
      if (t < 0.44) {
        return;
      }
      const localAlpha = t < 0.56 ? (t - 0.44) / 0.12 : 1 - (t - 0.65) / 0.35;
      const alpha = Math.max(0, Math.min(1, localAlpha));
      ctx.save();
      ctx.fillStyle = hexToRgba(task.color, 0.09 * alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = hexToRgba(task.color, 0.88 * alpha);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      ctx.restore();
      return;
    }

    if (evt.type === 'CLEAN_CELL') {
      if (t < 0.42) {
        return;
      }
      const alpha =
        t < 0.56 ? (t - 0.42) / 0.14 : Math.max(0, 1 - (t - 0.68) / 0.32);
      ctx.save();
      ctx.fillStyle = hexToRgba('#10b981', 0.12 * alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = hexToRgba('#10b981', 0.92 * alpha);
      ctx.lineWidth = 1.75;
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      if (t >= 0.46 && t <= 0.78) {
        const scanProgress = (t - 0.46) / 0.32;
        const scanX = rect.x + rect.width * scanProgress;
        ctx.strokeStyle = hexToRgba('#047857', 0.85 * alpha);
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(scanX, rect.y + 2);
        ctx.lineTo(scanX, rect.y + rect.height - 2);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (evt.type === 'FLAG_ANOMALY') {
      if (t < 0.42) {
        return;
      }
      const alpha =
        t < 0.56 ? (t - 0.42) / 0.14 : Math.max(0, 1 - (t - 0.72) / 0.28);
      ctx.save();
      ctx.fillStyle = hexToRgba('#f97316', 0.13 * alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = hexToRgba('#f97316', 0.94 * alpha);
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    if (evt.type === 'CALC_METRIC') {
      const sec = task.secondaryRect;
      if (sec && t >= 0.18 && t < 0.88) {
        const dragT =
          t < 0.56 ? easeInOutCubic((t - 0.18) / 0.38) : 1;
        const selAlpha =
          t < 0.62 ? 1 : Math.max(0, 1 - (t - 0.62) / 0.26);
        const selH = Math.max(18, sec.height * dragT);

        ctx.save();
        ctx.fillStyle = hexToRgba('#2563eb', 0.11 * selAlpha);
        ctx.fillRect(sec.x, sec.y, sec.width, selH);
        ctx.strokeStyle = hexToRgba('#2563eb', 0.9 * selAlpha);
        ctx.lineWidth = 1.6;
        ctx.strokeRect(sec.x + 0.5, sec.y + 0.5, sec.width - 1, selH - 1);

        // Excel-style fill handle at bottom-right of range selection
        ctx.fillStyle = hexToRgba('#2563eb', selAlpha);
        ctx.fillRect(sec.x + sec.width - 3.5, sec.y + selH - 3.5, 5.5, 5.5);
        ctx.restore();
      }

      const kpiStart = sec ? 0.72 : 0.48;
      if (t >= kpiStart) {
        const kpiAlpha =
          t < kpiStart + 0.12
            ? (t - kpiStart) / 0.12
            : Math.max(0, 1 - (t - (kpiStart + 0.14)) / 0.18);
        ctx.save();
        ctx.fillStyle = hexToRgba('#2563eb', 0.07 * kpiAlpha);
        drawRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 10);
        ctx.fill();
        ctx.strokeStyle = hexToRgba('#2563eb', 0.86 * kpiAlpha);
        ctx.lineWidth = 1.75;
        drawRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 10);
        ctx.stroke();
        ctx.restore();
      }
      return;
    }

    if (evt.type === 'DRAW_CHART') {
      // Minimalist dashed guide outline only during entry (0% -> 24%), zero dimension badge
      if (t >= 0.24) {
        return;
      }
      const alpha =
        t < 0.1
          ? t / 0.1
          : Math.max(0, 1 - (t - 0.12) / 0.12);
      if (alpha <= 0.01) {
        return;
      }
      const pad = 6;
      const boxX = rect.x + pad;
      const boxY = rect.y + pad;
      const boxW = Math.max(rect.width - pad * 2, 24);
      const boxH = Math.max(rect.height - pad * 2, 24);

      ctx.save();
      ctx.fillStyle = hexToRgba(task.color, 0.03 * alpha);
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 10);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(task.color, 0.72 * alpha);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Render crisp 1.5px cell flash outlines from diagonal column-wave
    for (const flash of this.cellFlashes) {
      const alpha = Math.max(0, 1 - flash.elapsed / flash.duration);
      if (alpha <= 0.01) {
        continue;
      }
      ctx.save();
      ctx.fillStyle = hexToRgba(flash.color, 0.08 * alpha);
      ctx.fillRect(flash.rect.x, flash.rect.y, flash.rect.width, flash.rect.height);
      ctx.strokeStyle = hexToRgba(flash.color, 0.88 * alpha);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(
        flash.rect.x + 0.5,
        flash.rect.y + 0.5,
        Math.max(flash.rect.width - 1, 1),
        Math.max(flash.rect.height - 1, 1),
      );
      ctx.restore();
    }

    // 2. Render active task construction overlays
    for (const task of this.activeTasks) {
      if (task.elapsed >= 0 && task.initialized) {
        this.renderTaskVisuals(ctx, task);
      }
    }

    // 3. Render Act 1 diagonal column-wave micro-pointers (strictly trail-free, no pills)
    if (this.columnWave) {
      for (const worker of this.columnWave.workers) {
        if (worker.hasValidPos) {
          drawMicroPointer(ctx, worker.x, worker.y, worker.color, worker.opacity);
        }
      }
    }

    // 4. Render task-bound micro-pointers (strictly trail-free, no pills)
    for (const c of this.cursors) {
      drawMicroPointer(ctx, c.x, c.y, c.color, c.opacity);
    }
  }

  private clearCanvas(): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  private emitStatus(): void {
    this.options.onStatusChange?.({
      state: this.playState,
      currentAct: this.currentAct,
      appliedCount: this.appliedIds.size,
      totalCount: this.events.length,
      speed: this.speed,
      activeLabel: this.activeLabel,
    });
  }
}
