import { describe, expect, it } from "vitest";
import { CircularSpriteCache, computePortraitCoverCrop, deriveMonogram } from "./sprite-cache.js";

describe("sprite-cache monogram & portrait cover crop", () => {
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

  it("initializes and destroys cleanly in headless Node environments", () => {
    const cache = new CircularSpriteCache({ spriteSize: 96 });
    expect(cache.getImageSprite(null)).toBeNull();
    expect(cache.getStats()).toEqual({
      loadedImages: 0,
      pendingImages: 0,
      failedImages: 0,
      fallbackBadges: 0,
    });
    cache.destroy();
    expect(cache.getFallbackBadgeSprite("Alpha")).toBeNull();
  });
});
