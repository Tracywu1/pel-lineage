import { describe, expect, it } from "vitest";
import { isPlaceholderAvatarFilename, selectPortraitAsset } from "./fetch-player-avatars.js";

describe("selectPortraitAsset", () => {
  it("fetches the untouched original when it already fits the width budget", () => {
    const selected = selectPortraitAsset(
      {
        url: "https://liquipedia.net/commons/images/1/12/small.jpg",
        thumburl: "https://liquipedia.net/commons/images/thumb/1/12/small.jpg/1024px-small.jpg",
        width: 690,
        height: 1035,
      },
      1024,
    );
    expect(selected).toEqual({
      downloadUrl: "https://liquipedia.net/commons/images/1/12/small.jpg",
      widthPx: 690,
      heightPx: 1035,
    });
  });

  it("caps oversized originals at the requested thumb width instead of downloading multi-MB files", () => {
    const selected = selectPortraitAsset(
      {
        url: "https://liquipedia.net/commons/images/c/cd/huge.jpg",
        thumburl: "https://liquipedia.net/commons/images/thumb/c/cd/huge.jpg/1024px-huge.jpg",
        width: 2400,
        height: 3600,
        thumbwidth: 1024,
        thumbheight: 1536,
      },
      1024,
    );
    expect(selected).toEqual({
      downloadUrl: "https://liquipedia.net/commons/images/thumb/c/cd/huge.jpg/1024px-huge.jpg",
      widthPx: 1024,
      heightPx: 1536,
    });
  });

  it("keeps the original when MediaWiki reports no explicit width", () => {
    const selected = selectPortraitAsset(
      { url: "https://cdn/original.png", thumburl: "https://cdn/thumb.png" },
      1024,
    );
    expect(selected?.downloadUrl).toBe("https://cdn/original.png");
    expect(selected?.widthPx).toBeNull();
  });

  it("falls back to the thumbnail when no original URL is exposed", () => {
    const selected = selectPortraitAsset(
      { thumburl: "https://cdn/thumb.jpg", thumbwidth: 1024, thumbheight: 1024, width: 2400 },
      1024,
    );
    expect(selected?.downloadUrl).toBe("https://cdn/thumb.jpg");
    expect(selected?.widthPx).toBe(1024);
  });

  it("returns null when there is no downloadable URL at all", () => {
    expect(selectPortraitAsset({ width: 800, height: 800 }, 1024)).toBeNull();
  });
});

describe("isPlaceholderAvatarFilename", () => {
  it("rejects Liquipedia no-image, placeholder and silhouette assets", () => {
    expect(isPlaceholderAvatarFilename("Infobox player NoImage.png")).toBe(true);
    expect(isPlaceholderAvatarFilename("PEL_logo.png")).toBe(true);
    expect(isPlaceholderAvatarFilename("Player placeholder.jpg")).toBe(true);
  });

  it("accepts genuine player portraits", () => {
    expect(isPlaceholderAvatarFilename("PEL 2021 S1 久我.jpg")).toBe(false);
    expect(isPlaceholderAvatarFilename("Tianba Qzz 2026 Summer.jpg")).toBe(false);
  });
});
