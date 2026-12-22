import { afterEach, describe, expect, it, vi } from "vitest";
import { CircularSpriteCache, computePortraitCoverCrop, deriveMonogram } from "./sprite-cache.js";

function createFake2DContext() {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "center",
    textBaseline: "middle",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
  };
}

describe("sprite-cache monogram, portrait cover crop, and offscreen baking", () => {
  const originalOffscreen = globalThis.OffscreenCanvas;
  const originalImage = globalThis.Image;

  afterEach(() => {
    globalThis.OffscreenCanvas = originalOffscreen;
    globalThis.Image = originalImage;
  });

  it("derives crisp monograms for CJK, camelCase, multi-word, short, and overridden labels", () => {
    expect(deriveMonogram("Alpha")).toBe("AL");
    expect(deriveMonogram("FlowChart")).toBe("FC");
    expect(deriveMonogram("neo matrix")).toBe("NM");
    expect(deriveMonogram("86")).toBe("86");
    expect(deriveMonogram("诚c")).toBe("诚");
    expect(deriveMonogram("CustomName", { customname: "CN" })).toBe("CN");
    expect(deriveMonogram("   ")).toBe("?");
  });

  it("crops tall portraits toward the upper head region and square/landscape images by bias", () => {
    const tall = computePortraitCoverCrop(360, 540);
    expect(tall.sw).toBe(tall.sh);
    expect(tall.sw).toBe(Math.round(360 * 0.68));
    expect(tall.sy).toBe(Math.round(540 * 0.04));

    const square = computePortraitCoverCrop(200, 200, 0.25);
    expect(square).toEqual({ sx: 0, sy: 0, sw: 200, sh: 200 });

    const wide = computePortraitCoverCrop(400, 200, 0.2);
    expect(wide).toEqual({ sx: 100, sy: 0, sw: 200, sh: 200 });
  });

  it("bakes circular image sprites and caches monogram fallback badges using OffscreenCanvas", () => {
    const mockCtx = createFake2DContext();
    class FakeOffscreenCanvas {
      public readonly width: number;
      public readonly height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      public getContext() {
        return mockCtx;
      }
    }

    const loadedImages: Array<{
      src: string;
      naturalWidth: number;
      naturalHeight: number;
      onload?: () => void;
      onerror?: () => void;
    }> = [];

    class FakeImage {
      public crossOrigin = "";
      public decoding = "";
      public naturalWidth = 360;
      public naturalHeight = 540;
      public width = 360;
      public height = 540;
      public onload?: () => void;
      public onerror?: () => void;
      private _src = "";
      public set src(val: string) {
        this._src = val;
        loadedImages.push(this);
      }
      public get src(): string {
        return this._src;
      }
    }

    globalThis.OffscreenCanvas = FakeOffscreenCanvas as unknown as typeof OffscreenCanvas;
    globalThis.Image = FakeImage as unknown as typeof Image;

    const onReady = vi.fn();
    const cache = new CircularSpriteCache({ spriteSize: 96, onSpriteReady: onReady });

    // Before image loads, returns fallback monogram sprite & kicks off async Image load
    const initial = cache.getNodeSprite("https://example.com/a.png", "Alpha", "#1D4ED8");
    expect(initial.isImage).toBe(false);
    expect(initial.sprite).not.toBeNull();
    expect(cache.getStats().pendingImages).toBe(1);
    expect(cache.getStats().fallbackBadges).toBe(1);

    // Repeat call returns cached fallback without duplicate Image fetch
    cache.getNodeSprite("https://example.com/a.png", "Alpha", "#1D4ED8");
    expect(loadedImages).toHaveLength(1);

    // Simulate onload -> bakes circular image sprite & triggers onSpriteReady
    loadedImages[0]?.onload?.();
    expect(onReady).toHaveBeenCalledTimes(1);
    const loaded = cache.getNodeSprite("https://example.com/a.png", "Alpha", "#1D4ED8");
    expect(loaded.isImage).toBe(true);
    expect(loaded.sprite).not.toBeNull();
    expect(cache.getStats().loadedImages).toBe(1);

    // Simulate failed image URL
    cache.getImageSprite("https://example.com/broken.png");
    loadedImages[1]?.onerror?.();
    expect(cache.getStats().failedImages).toBe(1);
    expect(cache.getImageSprite("https://example.com/broken.png")).toBeNull();

    cache.clear();
    expect(cache.getStats().loadedImages).toBe(0);
    cache.destroy();
    expect(cache.getFallbackBadgeSprite("Alpha")).toBeNull();
  });
});
