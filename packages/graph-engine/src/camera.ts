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

const DEFAULT_MIN_ZOOM = 0.35;
const DEFAULT_MAX_ZOOM = 3.5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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

  public setState(next: Partial<CameraState>): CameraState {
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

  public pan(dx: number, dy: number): CameraState {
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
   * Fits a world-space bounding box into the given CSS viewport dimensions,
   * respecting uniform or directional padding (e.g. left swimlane header + top ruler).
   */
  public fitBounds(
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

    this.zoom = targetZoom;
    this.x = screenCenterX - worldCenterX * targetZoom;
    this.y = screenCenterY - worldCenterY * targetZoom;
    return this.getState();
  }
}
