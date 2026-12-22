import type { Canvas2DContextLike } from "./types.js";

export type OffscreenSurfaceHandle = OffscreenCanvas | HTMLCanvasElement;

export interface OffscreenLayerStats {
  readonly hits: number;
  readonly misses: number;
  readonly lastKey: string | null;
}

function createSurface(
  widthPx: number,
  heightPx: number,
): {
  canvas: OffscreenSurfaceHandle;
  ctx: Canvas2DContextLike;
} | null {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(widthPx, heightPx);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      return { canvas, ctx: ctx as unknown as Canvas2DContextLike };
    }
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      return { canvas, ctx: ctx as unknown as Canvas2DContextLike };
    }
  }
  return null;
}

/**
 * Reusable DPR-aware offscreen canvas backing store with deterministic key invalidation.
 * Gracefully returns null in headless environments without OffscreenCanvas or DOM.
 */
export class OffscreenLayerCache {
  private surface: OffscreenSurfaceHandle | null = null;
  private ctx: Canvas2DContextLike | null = null;
  private widthPx = 0;
  private heightPx = 0;
  private lastKey: string | null = null;
  private hits = 0;
  private misses = 0;

  public ensureRendered(
    key: string,
    cssWidth: number,
    cssHeight: number,
    dpr: number,
    paint: (ctx: Canvas2DContextLike) => void,
  ): { readonly surface: OffscreenSurfaceHandle; readonly hit: boolean } | null {
    const targetW = Math.max(1, Math.round(cssWidth * dpr));
    const targetH = Math.max(1, Math.round(cssHeight * dpr));

    if (
      this.surface &&
      this.ctx &&
      this.lastKey === key &&
      this.widthPx === targetW &&
      this.heightPx === targetH
    ) {
      this.hits += 1;
      return { surface: this.surface, hit: true };
    }

    if (!this.surface || !this.ctx) {
      const created = createSurface(targetW, targetH);
      if (!created) {
        return null;
      }
      this.surface = created.canvas;
      this.ctx = created.ctx;
      this.widthPx = targetW;
      this.heightPx = targetH;
    } else if (this.widthPx !== targetW || this.heightPx !== targetH) {
      this.surface.width = targetW;
      this.surface.height = targetH;
      this.widthPx = targetW;
      this.heightPx = targetH;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (ctx.clearRect) {
      ctx.clearRect(0, 0, targetW, targetH);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(ctx);
    ctx.restore();

    this.lastKey = key;
    this.misses += 1;
    return { surface: this.surface, hit: false };
  }

  public invalidate(): void {
    this.lastKey = null;
  }

  public getStats(): OffscreenLayerStats {
    return {
      hits: this.hits,
      misses: this.misses,
      lastKey: this.lastKey,
    };
  }

  public destroy(): void {
    this.surface = null;
    this.ctx = null;
    this.lastKey = null;
    this.widthPx = 0;
    this.heightPx = 0;
  }
}

/**
 * Formats a compact deterministic camera key (rounded to 1/100th px & 1/10000th zoom)
 * for offscreen layer cache invalidation.
 */
export function buildCameraCacheKey(x: number, y: number, zoom: number): string {
  return `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(zoom * 10000)}`;
}
