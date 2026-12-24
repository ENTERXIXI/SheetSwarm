import type { DashboardAct, SwarmEvent } from '../core/types';

export type SwarmSpeed = 1 | 1.5 | 2;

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

interface SwarmCursor {
  id: number;
  color: string;
  role: string;
  x: number;
  y: number;
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
  progress: number;
  duration: number;
  trail: Point[];
  activeLabel: string | null;
  isTaskAssigned: boolean;
}

interface SelectionPulse {
  rect: LocalRect;
  color: string;
  label: string;
  age: number;
  duration: number;
  drawCorners: boolean;
}

const CURSOR_PALETTE = [
  '#2563eb',
  '#10b981',
  '#f97316',
  '#8b5cf6',
  '#0ea5e9',
  '#ec4899',
  '#14b8a6',
  '#f59e0b',
  '#6366f1',
  '#ef4444',
];

const CURSOR_ROLES = [
  '清洗代理',
  '公式引擎',
  '图表画师',
  '异动哨兵',
  '桑基建模',
  '热力分析',
  '树图布局',
  '趋势推演',
  '口径审计',
  '指标校准',
];

const MAX_TRAIL_POINTS = 14;
const MAX_FRAME_DT_MS = 50;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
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
  private readonly cursorTotal: number;

  private cursors: SwarmCursor[] = [];
  private pulses: SelectionPulse[] = [];
  private events: SwarmEvent[] = [];
  private appliedIds = new Set<string>();
  private eventCursor = 0;

  private width = 0;
  private height = 0;
  private dpr = 1;

  private playState: SwarmPlayState = 'idle';
  private currentAct: DashboardAct = 1;
  private speed: SwarmSpeed = 1;
  private activeLabel = '就绪 · 等待蜂群调度';

  private currentEvent: SwarmEvent | null = null;
  private currentEventElapsed = 0;
  private currentEventDuration = 450;
  private currentEventApplied = false;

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
    this.cursorTotal = options.cursorCount ?? 30;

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
    this.currentEvent = null;
    this.currentEventElapsed = 0;
    this.currentEventApplied = false;
    this.pulses = [];
    this.playState = 'idle';
    this.currentAct = this.events[0]?.act ?? 1;
    this.activeLabel = `已载入 ${this.events.length} 条蜂群事件`;
    this.resetCursorAssignments();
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
    if (!this.currentEvent) {
      this.advanceToNextEvent();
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
    this.currentEvent = null;
    this.currentEventElapsed = 0;
    this.currentEventApplied = false;
    this.pulses = [];
    this.currentAct = 1;
    this.options.onActChange?.(1);
    this.resetCursorAssignments();
    this.playState = 'playing';
    this.pausedByVisibility = false;

    if (this.reducedMotion) {
      this.instantFinish();
      return;
    }

    this.advanceToNextEvent();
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

    // Find first unapplied event in or after the selected act
    const nextIdx = this.events.findIndex(
      (evt) => (evt.act ?? 1) >= act && !this.appliedIds.has(evt.id),
    );
    if (nextIdx === -1) {
      this.completePlayback();
      return;
    }

    this.eventCursor = nextIdx;
    this.currentEvent = null;
    this.currentEventElapsed = 0;
    this.currentEventApplied = false;

    if (this.playState === 'playing') {
      this.advanceToNextEvent();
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
    for (const evt of this.events) {
      if (!this.appliedIds.has(evt.id)) {
        this.appliedIds.add(evt.id);
        this.options.onEventApply(evt);
      }
    }
    this.eventCursor = this.events.length;
    this.currentEvent = null;
    this.pulses = [];
    this.playState = 'completed';
    this.activeLabel = `极速完成 · ${this.events.length}/${this.events.length} 项任务已就绪`;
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
    this.cursors = [];
    const w = Math.max(this.width, 320);
    const h = Math.max(this.height, 320);

    for (let i = 0; i < this.cursorTotal; i++) {
      const startX = ((i * 73) % 100) / 100 * w;
      const startY = ((i * 41) % 100) / 100 * h;
      const start: Point = { x: startX, y: startY };
      const cursor: SwarmCursor = {
        id: i,
        color: CURSOR_PALETTE[i % CURSOR_PALETTE.length],
        role: `${CURSOR_ROLES[i % CURSOR_ROLES.length]} #${i + 1}`,
        x: startX,
        y: startY,
        p0: start,
        p1: start,
        p2: start,
        p3: start,
        progress: 1,
        duration: 900 + (i % 7) * 180,
        trail: [start],
        activeLabel: null,
        isTaskAssigned: false,
      };
      this.assignAmbientPath(cursor);
      this.cursors.push(cursor);
    }
  }

  private resetCursorAssignments(): void {
    for (const c of this.cursors) {
      c.isTaskAssigned = false;
      c.activeLabel = null;
      c.trail = [{ x: c.x, y: c.y }];
      this.assignAmbientPath(c);
    }
  }

  private assignAmbientPath(cursor: SwarmCursor): void {
    const w = Math.max(this.width, 300);
    const h = Math.max(this.height, 260);
    const margin = 24;
    const target: Point = {
      x: margin + Math.random() * Math.max(w - margin * 2, 40),
      y: margin + Math.random() * Math.max(h - margin * 2, 40),
    };
    this.steerCursor(cursor, target, 1200 + Math.random() * 1400, null, false);
  }

  private steerCursor(
    cursor: SwarmCursor,
    target: Point,
    durationMs: number,
    activeLabel: string | null,
    isTaskAssigned: boolean,
  ): void {
    const start: Point = { x: cursor.x, y: cursor.y };
    const dx = target.x - start.x;
    const dy = target.y - start.y;
    const spread = Math.min(Math.hypot(dx, dy) * 0.35, 160);
    const angle = Math.atan2(dy, dx) + Math.PI / 2;
    const dir = cursor.id % 2 === 0 ? 1 : -1;

    cursor.p0 = start;
    cursor.p1 = {
      x: start.x + dx * 0.32 + Math.cos(angle) * spread * dir,
      y: start.y + dy * 0.32 + Math.sin(angle) * spread * dir,
    };
    cursor.p2 = {
      x: start.x + dx * 0.72 - Math.cos(angle) * spread * 0.5 * dir,
      y: start.y + dy * 0.72 - Math.sin(angle) * spread * 0.5 * dir,
    };
    cursor.p3 = target;
    cursor.progress = 0;
    cursor.duration = Math.max(durationMs, 140);
    cursor.activeLabel = activeLabel;
    cursor.isTaskAssigned = isTaskAssigned;
  }

  private resolveLocalRect(event: SwarmEvent): LocalRect {
    const hostRect = this.host.getBoundingClientRect();
    const raw = this.options.resolveTargetRect(event);
    if (raw && raw.width > 0 && raw.height > 0) {
      return {
        x: raw.left - hostRect.left,
        y: raw.top - hostRect.top,
        width: raw.width,
        height: raw.height,
      };
    }

    // Dynamic proportional fallback relative to current host viewport (zero hardcoded coordinates)
    const fallbackW = Math.max(hostRect.width * 0.32, 120);
    const fallbackH = Math.max(hostRect.height * 0.22, 64);
    return {
      x: (hostRect.width - fallbackW) * 0.5,
      y: (hostRect.height - fallbackH) * 0.45,
      width: fallbackW,
      height: fallbackH,
    };
  }

  private advanceToNextEvent(): void {
    while (
      this.eventCursor < this.events.length &&
      this.appliedIds.has(this.events[this.eventCursor].id)
    ) {
      this.eventCursor++;
    }

    if (this.eventCursor >= this.events.length) {
      this.completePlayback();
      return;
    }

    const evt = this.events[this.eventCursor++];
    const targetAct = evt.act ?? 1;
    if (targetAct !== this.currentAct) {
      this.currentAct = targetAct;
      this.options.onActChange?.(targetAct);
    }

    this.syncSize();
    const localRect = this.resolveLocalRect(evt);

    this.currentEvent = evt;
    this.currentEventElapsed = 0;
    this.currentEventDuration = evt.durationMs ?? 520;
    this.currentEventApplied = false;
    this.activeLabel = evt.label ?? this.describeEvent(evt);

    const assignedCount = Math.min(
      Math.max(evt.cursorCount ?? 6, 3),
      this.cursors.length,
    );
    const eventColor = evt.cursorColor ?? '#2563eb';
    const travelMs = Math.max(this.currentEventDuration * 0.62, 180);

    // Release old labels first
    for (const c of this.cursors) {
      c.activeLabel = null;
      c.isTaskAssigned = false;
    }

    // Dispatch a swarm subset to perimeter/interior anchor points of localRect
    const startIdx = (this.eventCursor * 3) % this.cursors.length;
    for (let i = 0; i < assignedCount; i++) {
      const cursor = this.cursors[(startIdx + i) % this.cursors.length];
      const targetPt = this.pickTargetPoint(localRect, i, assignedCount, evt.type);
      const label = i === 0 ? this.shortRoleForEvent(evt) : null;
      cursor.color = i < 2 ? eventColor : CURSOR_PALETTE[cursor.id % CURSOR_PALETTE.length];
      this.steerCursor(cursor, targetPt, travelMs * (0.82 + (i % 3) * 0.12), label, true);
    }

    this.pulses.push({
      rect: localRect,
      color: eventColor,
      label: this.shortRoleForEvent(evt),
      age: 0,
      duration: Math.max(this.currentEventDuration * 1.45, 760),
      drawCorners: evt.type === 'DRAW_CHART',
    });

    this.emitStatus();
  }

  private pickTargetPoint(
    rect: LocalRect,
    index: number,
    total: number,
    type: SwarmEvent['type'],
  ): Point {
    if (type === 'DRAW_CHART') {
      // Outline chart frame along corners and edges
      const perimeterPositions: Point[] = [
        { x: rect.x + 8, y: rect.y + 8 },
        { x: rect.x + rect.width - 8, y: rect.y + 8 },
        { x: rect.x + rect.width - 8, y: rect.y + rect.height - 8 },
        { x: rect.x + 8, y: rect.y + rect.height - 8 },
        { x: rect.x + rect.width * 0.5, y: rect.y + 10 },
        { x: rect.x + rect.width * 0.5, y: rect.y + rect.height - 10 },
        { x: rect.x + rect.width * 0.28, y: rect.y + rect.height * 0.5 },
        { x: rect.x + rect.width * 0.72, y: rect.y + rect.height * 0.5 },
      ];
      const base = perimeterPositions[index % perimeterPositions.length];
      return {
        x: base.x + (Math.random() - 0.5) * 14,
        y: base.y + (Math.random() - 0.5) * 14,
      };
    }

    const ratio = total > 1 ? index / (total - 1) : 0.5;
    return {
      x: rect.x + rect.width * (0.18 + ratio * 0.64),
      y: rect.y + rect.height * (0.25 + ((index % 3) / 2) * 0.5),
    };
  }

  private shortRoleForEvent(evt: SwarmEvent): string {
    switch (evt.type) {
      case 'CLEAN_CELL':
        return '清洗校准';
      case 'CALC_METRIC':
        return '公式汇总';
      case 'DRAW_CHART':
        return '图表施工';
      case 'FLAG_ANOMALY':
        return '异动预警';
    }
  }

  private describeEvent(evt: SwarmEvent): string {
    switch (evt.type) {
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
    this.currentEvent = null;
    this.playState = 'completed';
    this.activeLabel = `施工完成 · 30 代理已完成全部 ${this.events.length} 项任务`;
    this.resetCursorAssignments();
    this.emitStatus();
    // Keep soft ambient finish fade for 650ms then stop loop cleanly
    this.finishTimer = window.setTimeout(() => {
      this.finishTimer = null;
      if (this.playState === 'completed' && !this.destroyed) {
        this.pulses = [];
        this.stopLoop();
        this.clearCanvas();
      }
    }, 650);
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

  private update(dt: number): void {
    // Update active event timeline
    if (this.playState === 'playing' && this.currentEvent) {
      this.currentEventElapsed += dt;

      // Apply underlying DOM/chart state right as the swarm arrives (~55% of event)
      if (
        !this.currentEventApplied &&
        this.currentEventElapsed >= this.currentEventDuration * 0.55
      ) {
        this.currentEventApplied = true;
        if (!this.appliedIds.has(this.currentEvent.id)) {
          this.appliedIds.add(this.currentEvent.id);
          this.options.onEventApply(this.currentEvent);
          this.emitStatus();
        }
      }

      if (this.currentEventElapsed >= this.currentEventDuration) {
        this.advanceToNextEvent();
      }
    }

    // Update all 30 cursors along cubic Bezier paths
    for (const c of this.cursors) {
      c.progress = Math.min(c.progress + dt / c.duration, 1);
      const eased = easeInOutCubic(c.progress);
      const pos = cubicBezier(c.p0, c.p1, c.p2, c.p3, eased);
      c.x = pos.x;
      c.y = pos.y;

      c.trail.push({ x: c.x, y: c.y });
      if (c.trail.length > MAX_TRAIL_POINTS) {
        c.trail.shift();
      }

      if (c.progress >= 1 && !c.isTaskAssigned) {
        this.assignAmbientPath(c);
      }
    }

    // Update selection highlight pulses
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      this.pulses[i].age += dt;
      if (this.pulses[i].age >= this.pulses[i].duration) {
        this.pulses.splice(i, 1);
      }
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Draw selection pulses (dashed border + subtle glow + optional chart corner handles)
    for (const pulse of this.pulses) {
      const t = Math.min(pulse.age / pulse.duration, 1);
      const fade = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
      const alpha = Math.max(fade, 0);
      const { x, y, width, height } = pulse.rect;

      ctx.save();
      ctx.fillStyle = hexToRgba(pulse.color, 0.08 * alpha);
      ctx.fillRect(x, y, width, height);

      ctx.strokeStyle = hexToRgba(pulse.color, 0.88 * alpha);
      ctx.lineWidth = pulse.drawCorners ? 2 : 1.75;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -(pulse.age * 0.04);
      ctx.shadowColor = hexToRgba(pulse.color, 0.45 * alpha);
      ctx.shadowBlur = 10;
      ctx.strokeRect(x, y, width, height);
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;

      if (pulse.drawCorners) {
        const s = 6;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = hexToRgba(pulse.color, alpha);
        ctx.lineWidth = 1.5;
        const corners: Point[] = [
          { x, y },
          { x: x + width, y },
          { x, y: y + height },
          { x: x + width, y: y + height },
        ];
        for (const pt of corners) {
          ctx.fillRect(pt.x - s / 2, pt.y - s / 2, s, s);
          ctx.strokeRect(pt.x - s / 2, pt.y - s / 2, s, s);
        }
      }
      ctx.restore();
    }

    // 2. Draw motion trails and 30 collaborative triangular cursors
    for (const c of this.cursors) {
      // Gradient motion ribbon
      if (c.trail.length > 1) {
        const baseAlpha = c.isTaskAssigned ? 0.5 : 0.22;
        for (let i = 1; i < c.trail.length; i++) {
          const prev = c.trail[i - 1];
          const curr = c.trail[i];
          const ratio = i / c.trail.length;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.strokeStyle = hexToRgba(c.color, baseAlpha * ratio * ratio);
          ctx.lineWidth = (c.isTaskAssigned ? 3.2 : 2) * ratio;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }

      // Crisp triangular pointer
      const scale = c.isTaskAssigned ? 1.05 : 0.82;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(scale, scale);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 14);
      ctx.lineTo(4.2, 10.6);
      ctx.lineTo(10.8, 10.6);
      ctx.closePath();

      ctx.fillStyle = c.color;
      ctx.shadowColor = hexToRgba(c.color, 0.35);
      ctx.shadowBlur = c.isTaskAssigned ? 6 : 2;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      // Active worker role capsule pill
      if (c.activeLabel) {
        ctx.save();
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        const textWidth = ctx.measureText(c.activeLabel).width;
        const padX = 7;
        const pillW = textWidth + padX * 2;
        const pillH = 20;
        const px = Math.min(c.x + 12, Math.max(this.width - pillW - 6, 6));
        const py = Math.min(c.y + 12, Math.max(this.height - pillH - 6, 6));

        drawRoundedRect(ctx, px, py, pillW, pillH, 10);
        ctx.fillStyle = c.color;
        ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
        ctx.shadowBlur = 6;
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
