import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCameraCacheKey, OffscreenLayerCache } from "./offscreen-layers.js";

function makeStubCtx() {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
    fillText: vi.fn(),
    measureText: () => ({ width: 40 }),
  };
}

describe("OffscreenLayerCache", () => {
  const originalOffscreen = globalThis.OffscreenCanvas;

  afterEach(() => {
    globalThis.OffscreenCanvas = originalOffscreen;
  });

  it("returns null cleanly in headless Node when OffscreenCanvas is unavailable", () => {
    globalThis.OffscreenCanvas = undefined as unknown as typeof OffscreenCanvas;
    const cache = new OffscreenLayerCache();
    const res = cache.ensureRendered("k1", 800, 600, 1, () => {});
    expect(res).toBeNull();
    expect(buildCameraCacheKey(10.123, -20.456, 1.5)).toBe("1012,-2046,15000");
  });

  it("caches rendered offscreen frames by key, resizes on viewport change, and invalidates cleanly", () => {
    const stubCtx = makeStubCtx();
    class FakeOffscreenCanvas {
      public width: number;
      public height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      public getContext() {
        return stubCtx;
      }
    }
    globalThis.OffscreenCanvas = FakeOffscreenCanvas as unknown as typeof OffscreenCanvas;

    const cache = new OffscreenLayerCache();
    const paint = vi.fn();

    const r1 = cache.ensureRendered("k1", 800, 600, 2, paint);
    expect(r1?.hit).toBe(false);
    expect(paint).toHaveBeenCalledTimes(1);

    // Same key + same size -> 100% cache hit, paint not re-invoked
    const r2 = cache.ensureRendered("k1", 800, 600, 2, paint);
    expect(r2?.hit).toBe(true);
    expect(paint).toHaveBeenCalledTimes(1);

    // Viewport resize -> miss & resize backing surface
    const r3 = cache.ensureRendered("k1", 1024, 768, 2, paint);
    expect(r3?.hit).toBe(false);
    expect(paint).toHaveBeenCalledTimes(2);
    expect(cache.getStats()).toEqual({ hits: 1, misses: 2, lastKey: "k1" });

    cache.invalidate();
    const r4 = cache.ensureRendered("k1", 1024, 768, 2, paint);
    expect(r4?.hit).toBe(false);

    cache.destroy();
    expect(cache.getStats().lastKey).toBeNull();
  });
});
