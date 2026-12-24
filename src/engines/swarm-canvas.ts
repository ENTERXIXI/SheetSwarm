import type { DashboardAct, SwarmEvent } from '../core/types';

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

export interface SwarmCanvasOptions {
  host: HTMLElement;
  resolveTargetRect: (event: SwarmEvent) => DOMRect | null;
  resolveSecondaryRect?: (event: SwarmEvent) => DOMRect | null;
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
  trail: Point[];
  activeLabel: string | null;
  taskId: string | null;
}

interface ActiveTask {
  event: SwarmEvent;
  cursorId: number;
  slotIndex: number;
  color: string;
  roleLabel: string;
  elapsed: number;
  duration: number;
  applied: boolean;
  initialized: boolean;
  startPt: Point;
  bezierP1: Point;
  bezierP2: Point;
  targetRect: LocalRect;
  secondaryRect: LocalRect | null;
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

const MAX_TRAIL_POINTS = 7;
const MAX_FRAME_DT_MS = 50;
const STAGGER_INTERVAL_MS = 105;
const CURSOR_HOLD_BEFORE_FADE_MS = 120;
const CURSOR_FADE_OUT_MS = 220;
const CURSOR_FADE_IN_MS = 110;

function easeInOutCubic(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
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
  const spread = Math.min(dist * 0.24, 96);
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

export class SwarmCanvasEngine {
  private readonly host: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly options: SwarmCanvasOptions;

  private cursors: SwarmCursor[] = [];
  private activeTasks: ActiveTask[] = [];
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
    if (this.activeTasks.length === 0) {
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
      trail: [],
      activeLabel: null,
      taskId: null,
    }));
  }

  private resetCursorsHidden(): void {
    for (let i = 0; i < this.cursors.length; i++) {
      const c = this.cursors[i];
      c.color = WORKER_ROSTER[i].defaultColor;
      c.opacity = 0;
      c.holdRemainingMs = 0;
      c.trail = [];
      c.activeLabel = null;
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
  ): { cursorId: number; roleLabel: string; color: string; slotIndex: number } {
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
          roleLabel: WORKER_ROSTER[id].role,
          color: evt.cursorColor ?? WORKER_ROSTER[id].defaultColor,
          slotIndex: id,
        };
      }
      case 'CLEAN_CELL': {
        const id = pickFirstFree([3, 1]);
        return {
          cursorId: id,
          roleLabel: id === 3 ? '清洗校准' : '清洗复核',
          color: evt.cursorColor ?? '#10b981',
          slotIndex: id === 3 ? 0 : 1,
        };
      }
      case 'CALC_METRIC':
        return {
          cursorId: 4,
          roleLabel: '公式引擎',
          color: evt.cursorColor ?? '#2563eb',
          slotIndex: 0,
        };
      case 'FLAG_ANOMALY':
        return {
          cursorId: 5,
          roleLabel: '异动哨兵',
          color: evt.cursorColor ?? '#f97316',
          slotIndex: 0,
        };
      case 'DRAW_CHART': {
        const id = pickFirstFree([6, 7]);
        return {
          cursorId: id,
          roleLabel: WORKER_ROSTER[id].role,
          color: evt.cursorColor ?? WORKER_ROSTER[id].defaultColor,
          slotIndex: id === 6 ? 0 : 1,
        };
      }
    }
  }

  private defaultDurationForEvent(evt: SwarmEvent): number {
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
      case 'DRAW_CHART':
        return 920;
    }
  }

  private scheduleAvailableTasks(): void {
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
        roleLabel: worker.roleLabel,
        elapsed: initialDelay,
        duration: this.defaultDurationForEvent(cand),
        applied: false,
        initialized: false,
        startPt: { x: cursor.x, y: cursor.y },
        bezierP1: { x: cursor.x, y: cursor.y },
        bezierP2: { x: cursor.x, y: cursor.y },
        targetRect: { x: 0, y: 0, width: 0, height: 0 },
        secondaryRect: null,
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
        x: targetRect.x + 8,
        y: targetRect.y + 8,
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

    // If cursor was hidden, spawn gracefully nearby instead of flying from stale random corner
    if (cursor.opacity <= 0.05) {
      const offsetX = task.slotIndex % 2 === 0 ? -74 : 74;
      const offsetY = evt.type === 'DRAW_CHART' ? -44 : -52;
      cursor.x = Math.min(Math.max(dest.x + offsetX, 18), Math.max(this.width - 18, 18));
      cursor.y = Math.min(Math.max(dest.y + offsetY, 18), Math.max(this.height - 18, 18));
      cursor.trail = [{ x: cursor.x, y: cursor.y }];
    }

    cursor.color = task.color;
    cursor.activeLabel = task.roleLabel;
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
        return `渲染图表 ${evt.title}`;
      case 'FLAG_ANOMALY':
        return `标记异动 (${evt.rowIndex + 1}, ${evt.columnKey})`;
    }
  }

  private completePlayback(): void {
    this.clearFinishTimer();
    this.activeTasks = [];
    this.playState = 'completed';
    this.activeLabel = `施工完成 · 协同代理已完成全部 ${this.events.length} 项任务`;
    for (const c of this.cursors) {
      c.taskId = null;
      c.activeLabel = null;
      if (c.opacity > 0) {
        c.holdRemainingMs = 80;
      }
    }
    this.emitStatus();
    // Allow brief fade-out to opacity = 0 before stopping loop cleanly
    this.finishTimer = window.setTimeout(() => {
      this.finishTimer = null;
      if (this.playState === 'completed' && !this.destroyed) {
        this.resetCursorsHidden();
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
        return 0.85;
    }
  }

  private updateTaskCursorPosition(task: ActiveTask, t: number, dt: number): void {
    const cursor = this.cursors[task.cursorId];
    const evt = task.event;
    const rect = task.targetRect;
    const sec = task.secondaryRect;

    cursor.opacity = Math.min(1, cursor.opacity + dt / CURSOR_FADE_IN_MS);

    if (evt.type === 'DRAW_CHART') {
      const boxX = rect.x + 8;
      const boxY = rect.y + 8;
      const boxW = Math.max(rect.width - 16, 40);
      const boxH = Math.max(rect.height - 16, 40);
      const topLeft: Point = { x: boxX, y: boxY };

      if (t < 0.22) {
        const p = easeInOutCubic(t / 0.22);
        const pos = cubicBezier(task.startPt, task.bezierP1, task.bezierP2, topLeft, p);
        cursor.x = pos.x;
        cursor.y = pos.y;
      } else if (t < 0.28) {
        cursor.x = topLeft.x;
        cursor.y = topLeft.y;
      } else if (t < 0.84) {
        const dragT = easeInOutCubic((t - 0.28) / 0.56);
        cursor.x = boxX + boxW * dragT;
        cursor.y = boxY + boxH * dragT;
      } else {
        cursor.x = boxX + boxW;
        cursor.y = boxY + boxH;
      }
    } else if (evt.type === 'CALC_METRIC' && sec) {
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

    cursor.trail.push({ x: cursor.x, y: cursor.y });
    if (cursor.trail.length > MAX_TRAIL_POINTS) {
      cursor.trail.shift();
    }
  }

  private update(dt: number): void {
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
        cursor.activeLabel = null;
        cursor.holdRemainingMs = CURSOR_HOLD_BEFORE_FADE_MS;
      }
    }

    // Advance scheduler if playing
    if (this.playState === 'playing' && completedIndices.length > 0) {
      this.scheduleAvailableTasks();
    } else if (
      this.playState === 'playing' &&
      this.activeTasks.length === 0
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
        if (c.trail.length > 0) {
          c.trail.shift();
        }
        if (c.opacity === 0) {
          c.trail = [];
          c.activeLabel = null;
        }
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
      ctx.fillStyle = hexToRgba(task.color, 0.11 * alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = hexToRgba(task.color, 0.92 * alpha);
      ctx.lineWidth = 1.75;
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
      ctx.fillStyle = hexToRgba('#10b981', 0.13 * alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = hexToRgba('#10b981', 0.95 * alpha);
      ctx.lineWidth = 2;
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
      // Precision horizontal scan beam
      if (t >= 0.46 && t <= 0.78) {
        const scanProgress = (t - 0.46) / 0.32;
        const scanX = rect.x + rect.width * scanProgress;
        ctx.strokeStyle = hexToRgba('#047857', 0.85 * alpha);
        ctx.lineWidth = 2;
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
      ctx.fillStyle = hexToRgba('#f97316', 0.14 * alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = hexToRgba('#f97316', 0.95 * alpha);
      ctx.lineWidth = 2;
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
        ctx.fillStyle = hexToRgba('#2563eb', 0.12 * selAlpha);
        ctx.fillRect(sec.x, sec.y, sec.width, selH);
        ctx.strokeStyle = hexToRgba('#2563eb', 0.92 * selAlpha);
        ctx.lineWidth = 1.75;
        ctx.strokeRect(sec.x + 0.5, sec.y + 0.5, sec.width - 1, selH - 1);

        // Excel-style fill handle at bottom-right of range selection
        ctx.fillStyle = hexToRgba('#2563eb', selAlpha);
        ctx.fillRect(sec.x + sec.width - 4, sec.y + selH - 4, 6, 6);
        ctx.restore();
      }

      const kpiStart = sec ? 0.72 : 0.48;
      if (t >= kpiStart) {
        const kpiAlpha =
          t < kpiStart + 0.12
            ? (t - kpiStart) / 0.12
            : Math.max(0, 1 - (t - (kpiStart + 0.14)) / 0.18);
        ctx.save();
        ctx.fillStyle = hexToRgba('#2563eb', 0.08 * kpiAlpha);
        drawRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 10);
        ctx.fill();
        ctx.strokeStyle = hexToRgba('#2563eb', 0.9 * kpiAlpha);
        ctx.lineWidth = 2;
        drawRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 10);
        ctx.stroke();
        ctx.restore();
      }
      return;
    }

    if (evt.type === 'DRAW_CHART') {
      if (t < 0.2) {
        return;
      }
      const boxX = rect.x + 8;
      const boxY = rect.y + 8;
      const boxW = Math.max(rect.width - 16, 40);
      const boxH = Math.max(rect.height - 16, 40);

      const dragT =
        t < 0.28
          ? 0.04
          : t < 0.84
            ? easeInOutCubic((t - 0.28) / 0.56)
            : 1;
      const curW = Math.max(12, boxW * dragT);
      const curH = Math.max(12, boxH * dragT);
      const alpha = t < 0.85 ? 1 : Math.max(0, 1 - (t - 0.85) / 0.15);

      ctx.save();
      ctx.fillStyle = hexToRgba(task.color, 0.07 * alpha);
      ctx.fillRect(boxX, boxY, curW, curH);

      ctx.strokeStyle = hexToRgba(task.color, 0.9 * alpha);
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -(task.elapsed * 0.03);
      ctx.strokeRect(boxX, boxY, curW, curH);
      ctx.setLineDash([]);

      // Four white square corner handles
      const s = 6;
      ctx.fillStyle = hexToRgba('#ffffff', alpha);
      ctx.strokeStyle = hexToRgba(task.color, alpha);
      ctx.lineWidth = 1.5;
      const corners: Point[] = [
        { x: boxX, y: boxY },
        { x: boxX + curW, y: boxY },
        { x: boxX, y: boxY + curH },
        { x: boxX + curW, y: boxY + curH },
      ];
      for (const pt of corners) {
        ctx.fillRect(pt.x - s / 2, pt.y - s / 2, s, s);
        ctx.strokeRect(pt.x - s / 2, pt.y - s / 2, s, s);
      }

      // Live pixel dimension micro-badge while dragging
      if (t >= 0.28 && t < 0.88) {
        const sizeText = `${Math.round(curW)} × ${Math.round(curH)}`;
        ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx.measureText(sizeText).width;
        const badgeW = tw + 12;
        const badgeH = 18;
        const bx = Math.max(
          boxX + 4,
          Math.min(boxX + curW - badgeW - 6, this.width - badgeW - 8),
        );
        const by = Math.max(boxY + curH - badgeH - 6, boxY + 4);
        drawRoundedRect(ctx, bx, by, badgeW, badgeH, 5);
        ctx.fillStyle = hexToRgba('#0f172a', 0.82 * alpha);
        ctx.fill();
        ctx.fillStyle = hexToRgba('#ffffff', alpha);
        ctx.textBaseline = 'middle';
        ctx.fillText(sizeText, bx + 6, by + badgeH / 2 + 0.5);
      }

      ctx.restore();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Render active construction overlays (cell borders, Excel column drag selection, chart bounding box)
    for (const task of this.activeTasks) {
      if (task.elapsed >= 0 && task.initialized) {
        this.renderTaskVisuals(ctx, task);
      }
    }

    // 2. Render only cursors with opacity > 0 (every visible cursor is task-bound or fading stationary)
    for (const c of this.cursors) {
      if (c.opacity <= 0.01) {
        continue;
      }

      // Soft, short motion trail (MAX_TRAIL_POINTS = 7)
      if (c.trail.length > 1) {
        const baseAlpha = 0.28 * c.opacity;
        for (let i = 1; i < c.trail.length; i++) {
          const prev = c.trail[i - 1];
          const curr = c.trail[i];
          const ratio = i / c.trail.length;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.strokeStyle = hexToRgba(c.color, baseAlpha * ratio * ratio);
          ctx.lineWidth = 2.6 * ratio;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }

      // Crisp triangular pointer
      ctx.save();
      ctx.globalAlpha = c.opacity;
      ctx.translate(c.x, c.y);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 14);
      ctx.lineTo(4.2, 10.6);
      ctx.lineTo(10.8, 10.6);
      ctx.closePath();

      ctx.fillStyle = c.color;
      ctx.shadowColor = hexToRgba(c.color, 0.32);
      ctx.shadowBlur = 5;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      // Role capsule pill only while actively executing a task
      if (c.activeLabel && c.taskId !== null && c.opacity > 0.2) {
        ctx.save();
        ctx.globalAlpha = c.opacity;
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        const textWidth = ctx.measureText(c.activeLabel).width;
        const padX = 7;
        const pillW = textWidth + padX * 2;
        const pillH = 20;
        const px = Math.min(c.x + 12, Math.max(this.width - pillW - 6, 6));
        const py = Math.min(c.y + 12, Math.max(this.height - pillH - 6, 6));

        drawRoundedRect(ctx, px, py, pillW, pillH, 10);
        ctx.fillStyle = c.color;
        ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
        ctx.shadowBlur = 5;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(c.activeLabel, px + padX, py + pillH / 2 + 0.5);
        ctx.restore();
      }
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
