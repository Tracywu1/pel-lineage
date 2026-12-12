export interface Point2D {
  x: number;
  y: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface WorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface FitPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CameraOptions {
  minZoom?: number;
  maxZoom?: number;
  initial?: Partial<CameraState>;
}

export interface CameraAnimationOptions {
  /** Animation duration in milliseconds (default: 360) */
  durationMs?: number;
  /** Optional explicit start timestamp in ms (defaults to performance.now()) */
  startTimeMs?: number;
}

export interface CameraAnimationStepResult {
  state: CameraState;
  active: boolean;
}

interface ActiveCameraAnimation {
  from: CameraState;
  to: CameraState;
  startTimeMs: number;
  durationMs: number;
}

const DEFAULT_MIN_ZOOM = 0.35;
const DEFAULT_MAX_ZOOM = 3.5;
const DEFAULT_ANIMATION_MS = 360;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function easeOutCubic(t: number): number {
  const clamped = clamp(t, 0, 1);
  const inv = 1 - clamped;
  return 1 - inv * inv * inv;
}

function nowTimestamp(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function normalizePadding(padding: number | Partial<FitPadding> | undefined): FitPadding {
  if (typeof padding === "number") {
    return { top: padding, right: padding, bottom: padding, left: padding };
  }
  return {
    top: padding?.top ?? 24,
    right: padding?.right ?? 24,
    bottom: padding?.bottom ?? 24,
    left: padding?.left ?? 24,
  };
}

/**
 * Pure framework-agnostic 2D affine camera mapping world coordinates to CSS screen pixels:
 *   screenX = worldX * zoom + x
 *   screenY = worldY * zoom + y
 */
export class Camera2D {
  public readonly minZoom: number;
  public readonly maxZoom: number;

  private x: number;
  private y: number;
  private zoom: number;
  private animation: ActiveCameraAnimation | null = null;

  constructor(options?: CameraOptions) {
    this.minZoom = options?.minZoom ?? DEFAULT_MIN_ZOOM;
    this.maxZoom = options?.maxZoom ?? DEFAULT_MAX_ZOOM;
    if (this.minZoom <= 0 || this.maxZoom < this.minZoom) {
      throw new RangeError("Invalid camera zoom bounds");
    }

    this.x = options?.initial?.x ?? 0;
    this.y = options?.initial?.y ?? 0;
    this.zoom = clamp(options?.initial?.zoom ?? 1, this.minZoom, this.maxZoom);
  }

  public getState(): CameraState {
    return {
      x: this.x,
      y: this.y,
      zoom: this.zoom,
    };
  }

  public isAnimating(): boolean {
    return this.animation !== null;
  }

  public cancelAnimation(): void {
    this.animation = null;
  }

  public setState(next: Partial<CameraState>): CameraState {
    this.animation = null;
    if (next.x !== undefined && Number.isFinite(next.x)) {
      this.x = next.x;
    }
    if (next.y !== undefined && Number.isFinite(next.y)) {
      this.y = next.y;
    }
    if (next.zoom !== undefined && Number.isFinite(next.zoom)) {
      this.zoom = clamp(next.zoom, this.minZoom, this.maxZoom);
    }
    return this.getState();
  }

  /**
   * Starts a smooth easeOutCubic transition from the current state to `target`.
   * Drive progression via `stepAnimation(nowMs)` on each animation frame.
   */
  public animateTo(target: Partial<CameraState>, options?: CameraAnimationOptions): CameraState {
    const durationMs = options?.durationMs ?? DEFAULT_ANIMATION_MS;
    const to: CameraState = {
      x: target.x !== undefined && Number.isFinite(target.x) ? target.x : this.x,
      y: target.y !== undefined && Number.isFinite(target.y) ? target.y : this.y,
      zoom:
        target.zoom !== undefined && Number.isFinite(target.zoom)
          ? clamp(target.zoom, this.minZoom, this.maxZoom)
          : this.zoom,
    };

    if (durationMs <= 0) {
      return this.setState(to);
    }

    const dx = Math.abs(to.x - this.x);
    const dy = Math.abs(to.y - this.y);
    const dz = Math.abs(to.zoom - this.zoom);
    if (dx < 0.25 && dy < 0.25 && dz < 1e-4) {
      return this.setState(to);
    }

    this.animation = {
      from: this.getState(),
      to,
      startTimeMs: options?.startTimeMs ?? nowTimestamp(),
      durationMs,
    };
    return this.getState();
  }

  /**
   * Advances any active `animateTo` transition using easeOutCubic interpolation.
   */
  public stepAnimation(nowMs: number = nowTimestamp()): CameraAnimationStepResult {
    const anim = this.animation;
    if (!anim) {
      return { state: this.getState(), active: false };
    }

    const rawT = (nowMs - anim.startTimeMs) / anim.durationMs;
    if (rawT >= 1) {
      this.x = anim.to.x;
      this.y = anim.to.y;
      this.zoom = anim.to.zoom;
      this.animation = null;
      return { state: this.getState(), active: false };
    }

    const eased = easeOutCubic(rawT);
    this.x = anim.from.x + (anim.to.x - anim.from.x) * eased;
    this.y = anim.from.y + (anim.to.y - anim.from.y) * eased;
    this.zoom = clamp(
      anim.from.zoom + (anim.to.zoom - anim.from.zoom) * eased,
      this.minZoom,
      this.maxZoom,
    );
    return { state: this.getState(), active: true };
  }

  public worldToScreen(wx: number, wy: number): Point2D {
    return {
      x: wx * this.zoom + this.x,
      y: wy * this.zoom + this.y,
    };
  }

  public screenToWorld(sx: number, sy: number): Point2D {
    return {
      x: (sx - this.x) / this.zoom,
      y: (sy - this.y) / this.zoom,
    };
  }

  /**
   * Computes the visible world-space AABB for a CSS viewport of size (viewportWidth, viewportHeight),
   * optionally expanded by `paddingWorld` on all sides for viewport culling queries.
   */
  public getVisibleWorldBounds(
    viewportWidth: number,
    viewportHeight: number,
    paddingWorld = 0,
  ): WorldBounds {
    const topLeft = this.screenToWorld(0, 0);
    const bottomRight = this.screenToWorld(Math.max(1, viewportWidth), Math.max(1, viewportHeight));
    return {
      minX: Math.min(topLeft.x, bottomRight.x) - paddingWorld,
      minY: Math.min(topLeft.y, bottomRight.y) - paddingWorld,
      maxX: Math.max(topLeft.x, bottomRight.x) + paddingWorld,
      maxY: Math.max(topLeft.y, bottomRight.y) + paddingWorld,
    };
  }

  public pan(dx: number, dy: number): CameraState {
    this.animation = null;
    this.x += dx;
    this.y += dy;
    return this.getState();
  }

  /**
   * Zooms multiplicatively around a fixed screen coordinate so the world point
   * directly under (screenX, screenY) remains stationary on screen.
   */
  public zoomAt(screenX: number, screenY: number, factor: number): CameraState {
    if (!Number.isFinite(factor) || factor <= 0) {
      return this.getState();
    }

    this.animation = null;
    const nextZoom = clamp(this.zoom * factor, this.minZoom, this.maxZoom);
    if (nextZoom === this.zoom) {
      return this.getState();
    }

    const worldAnchor = this.screenToWorld(screenX, screenY);
    this.zoom = nextZoom;
    this.x = screenX - worldAnchor.x * this.zoom;
    this.y = screenY - worldAnchor.y * this.zoom;
    return this.getState();
  }

  /**
   * Pure computation of the CameraState that fits `bounds` inside the viewport with directional padding.
   */
  public computeFitBoundsState(
    bounds: WorldBounds,
    viewportWidth: number,
    viewportHeight: number,
    padding?: number | Partial<FitPadding>,
  ): CameraState {
    const pad = normalizePadding(padding);
    const availableWidth = Math.max(1, viewportWidth - pad.left - pad.right);
    const availableHeight = Math.max(1, viewportHeight - pad.top - pad.bottom);

    const worldWidth = Math.max(1, bounds.maxX - bounds.minX);
    const worldHeight = Math.max(1, bounds.maxY - bounds.minY);

    const targetZoom = clamp(
      Math.min(availableWidth / worldWidth, availableHeight / worldHeight),
      this.minZoom,
      this.maxZoom,
    );

    const worldCenterX = (bounds.minX + bounds.maxX) / 2;
    const worldCenterY = (bounds.minY + bounds.maxY) / 2;
    const screenCenterX = pad.left + availableWidth / 2;
    const screenCenterY = pad.top + availableHeight / 2;

    return {
      zoom: targetZoom,
      x: screenCenterX - worldCenterX * targetZoom,
      y: screenCenterY - worldCenterY * targetZoom,
    };
  }

  /**
   * Fits a world-space bounding box into the given CSS viewport dimensions immediately.
   */
  public fitBounds(
    bounds: WorldBounds,
    viewportWidth: number,
    viewportHeight: number,
    padding?: number | Partial<FitPadding>,
  ): CameraState {
    const next = this.computeFitBoundsState(bounds, viewportWidth, viewportHeight, padding);
    return this.setState(next);
  }
}
