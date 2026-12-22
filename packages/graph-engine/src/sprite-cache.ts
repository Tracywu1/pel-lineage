export type SpriteSurface = OffscreenCanvas | HTMLCanvasElement;

export interface CircularSpritePalette {
  readonly surfaceColor: string;
  readonly mutedBgColor: string;
  readonly inkColor: string;
  readonly defaultRingColor: string;
}

export interface CircularSpriteCacheOptions {
  /** Backing pixel size of each cached circular sprite (default: 160 for crisp 2x DPR) */
  readonly spriteSize?: number;
  /** Upward crop bias for cover-fitting portraits (0 = top, 0.5 = center; default: 0.2) */
  readonly portraitVerticalBias?: number;
  /** Optional explicit monogram overrides keyed by lowercase label */
  readonly monogramOverrides?: Readonly<Record<string, string>>;
  /** Optional palette overrides for fallback badges and transparent image backdrops */
  readonly palette?: Partial<CircularSpritePalette>;
  /** Invoked whenever an async image finishes rasterizing so the renderer can repaint */
  readonly onSpriteReady?: () => void;
}

export interface SpriteCacheStats {
  readonly loadedImages: number;
  readonly pendingImages: number;
  readonly failedImages: number;
  readonly fallbackBadges: number;
}

const DEFAULT_PALETTE: CircularSpritePalette = {
  surfaceColor: "#FFFFFF",
  mutedBgColor: "#E7EBEF",
  inkColor: "#0D0F12",
  defaultRingColor: "#334155",
};

const CJK_CHAR_REGEX = /[\u4e00-\u9fff]/;

/**
 * Derives a crisp 1–2 character monogram for any entity label without a raster photo:
 * - Optional explicit overrides map (keyed by lowercase label)
 * - CJK labels -> first CJK character
 * - Short 1–2 char labels -> uppercased as-is
 * - Multi-word or camelCase labels -> first 2 initials
 * - General ASCII -> first 2 alphanumeric uppercase characters
 */
export function deriveMonogram(
  label: string,
  overrides?: Readonly<Record<string, string>>,
): string {
  const cleaned = label.trim();
  if (cleaned.length === 0) {
    return "?";
  }

  if (overrides) {
    const explicit = overrides[cleaned.toLowerCase()];
    if (explicit) {
      return explicit;
    }
  }

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch && CJK_CHAR_REGEX.test(ch)) {
      return ch;
    }
  }

  if (cleaned.length <= 2) {
    return cleaned.toUpperCase();
  }

  const words = cleaned.split(/[\s_.-]+/).filter((w) => w.length > 0);
  if (words.length >= 2 && words[0]?.[0] && words[1]?.[0]) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }

  const capitals = cleaned.match(/[A-Z]/g);
  if (capitals && capitals.length >= 2 && capitals[0] && capitals[1]) {
    return `${capitals[0]}${capitals[1]}`;
  }

  const alnum = cleaned.replace(/[^a-zA-Z0-9]/g, "");
  if (alnum.length >= 2) {
    return alnum.slice(0, 2).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function createOffscreenSurface(size: number): {
  canvas: SpriteSurface;
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
} | null {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      return { canvas, ctx };
    }
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      return { canvas, ctx };
    }
  }
  return null;
}

/**
 * Computes source crop rectangle for `cover` fitting with upper portrait head-zoom framing.
 * For tall half-body cutouts (`height / width > 1.25`), zooms into the centered upper square
 * (`68%` width, `y = 4%`) so subjects stay centered inside circular badges.
 */
export function computePortraitCoverCrop(
  srcWidth: number,
  srcHeight: number,
  verticalBias = 0.2,
): { sx: number; sy: number; sw: number; sh: number } {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const aspectRatio = safeH / safeW;

  if (aspectRatio > 1.25) {
    const side = Math.max(1, Math.round(safeW * 0.68));
    const sx = Math.round((safeW - side) * 0.5);
    const maxSy = Math.max(0, safeH - side);
    const sy = Math.min(maxSy, Math.round(safeH * 0.04));
    return { sx, sy, sw: side, sh: side };
  }

  const side = Math.min(safeW, safeH);
  const clampedBias = Math.max(0, Math.min(0.5, verticalBias));
  const sx = (safeW - side) * 0.5;
  const sy = (safeH - side) * clampedBias;
  return { sx, sy, sw: side, sh: side };
}

/**
 * Pure Canvas2D offscreen circular sprite cache for 60fps node rendering.
 * Rasterizes circular-clipped images and ring-bordered monogram fallback badges ONCE onto
 * OffscreenCanvas (or HTMLCanvasElement fallback), eliminating per-frame `ctx.clip()`.
 */
export class CircularSpriteCache {
  private readonly spriteSize: number;
  private readonly portraitVerticalBias: number;
  private readonly monogramOverrides?: Readonly<Record<string, string>>;
  private readonly palette: CircularSpritePalette;
  private readonly onSpriteReady?: () => void;

  private readonly imageSprites = new Map<string, SpriteSurface>();
  private readonly loadingUrls = new Set<string>();
  private readonly failedUrls = new Set<string>();
  private readonly fallbackSprites = new Map<string, SpriteSurface>();
  private destroyed = false;

  constructor(options?: CircularSpriteCacheOptions) {
    this.spriteSize = Math.max(32, Math.round(options?.spriteSize ?? 160));
    this.portraitVerticalBias = options?.portraitVerticalBias ?? 0.2;
    this.monogramOverrides = options?.monogramOverrides;
    this.palette = {
      surfaceColor: options?.palette?.surfaceColor ?? DEFAULT_PALETTE.surfaceColor,
      mutedBgColor: options?.palette?.mutedBgColor ?? DEFAULT_PALETTE.mutedBgColor,
      inkColor: options?.palette?.inkColor ?? DEFAULT_PALETTE.inkColor,
      defaultRingColor: options?.palette?.defaultRingColor ?? DEFAULT_PALETTE.defaultRingColor,
    };
    this.onSpriteReady = options?.onSpriteReady;
  }

  public getImageSprite(imageUrl: string | null | undefined): SpriteSurface | null {
    if (!imageUrl || imageUrl.length === 0 || this.destroyed) {
      return null;
    }
    const cached = this.imageSprites.get(imageUrl);
    if (cached) {
      return cached;
    }
    if (this.failedUrls.has(imageUrl) || this.loadingUrls.has(imageUrl)) {
      return null;
    }
    if (typeof Image === "undefined") {
      return null;
    }

    this.loadingUrls.add(imageUrl);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";

    img.onload = () => {
      this.loadingUrls.delete(imageUrl);
      if (this.destroyed) {
        return;
      }
      const sprite = this.bakeCircularImageSprite(img);
      if (sprite) {
        this.imageSprites.set(imageUrl, sprite);
        this.onSpriteReady?.();
      } else {
        this.failedUrls.add(imageUrl);
      }
    };

    img.onerror = () => {
      this.loadingUrls.delete(imageUrl);
      this.failedUrls.add(imageUrl);
    };

    img.src = imageUrl;
    return null;
  }

  public getFallbackBadgeSprite(label: string, ringColor?: string): SpriteSurface | null {
    if (this.destroyed) {
      return null;
    }
    const resolvedRingColor = ringColor ?? this.palette.defaultRingColor;
    const monogram = deriveMonogram(label, this.monogramOverrides);
    const key = `${monogram}::${resolvedRingColor}`;
    const cached = this.fallbackSprites.get(key);
    if (cached) {
      return cached;
    }

    const surface = createOffscreenSurface(this.spriteSize);
    if (!surface) {
      return null;
    }

    const { canvas, ctx } = surface;
    const size = this.spriteSize;
    const half = size * 0.5;
    const ringWidth = Math.max(4, Math.round(size * 0.085));
    const discRadius = half - ringWidth * 0.5 - 1;

    ctx.clearRect(0, 0, size, size);

    ctx.beginPath();
    ctx.arc(half, half, discRadius, 0, Math.PI * 2);
    ctx.fillStyle = this.palette.surfaceColor;
    ctx.fill();

    ctx.lineWidth = ringWidth;
    ctx.strokeStyle = resolvedRingColor;
    ctx.stroke();

    const fontSize = monogram.length === 1 ? Math.round(size * 0.44) : Math.round(size * 0.36);
    ctx.font = `800 ${fontSize}px "Inter", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = this.palette.inkColor;
    ctx.fillText(monogram, half, half + Math.round(size * 0.03));

    this.fallbackSprites.set(key, canvas);
    return canvas;
  }

  public getNodeSprite(
    imageUrl: string | null | undefined,
    label: string,
    ringColor?: string,
  ): { sprite: SpriteSurface | null; isImage: boolean } {
    const photo = this.getImageSprite(imageUrl);
    if (photo) {
      return { sprite: photo, isImage: true };
    }
    return {
      sprite: this.getFallbackBadgeSprite(label, ringColor),
      isImage: false,
    };
  }

  private bakeCircularImageSprite(img: HTMLImageElement): SpriteSurface | null {
    const surface = createOffscreenSurface(this.spriteSize);
    if (!surface) {
      return null;
    }
    const { canvas, ctx } = surface;
    const size = this.spriteSize;
    const half = size * 0.5;
    const radius = half - 1;

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW <= 0 || srcH <= 0) {
      return null;
    }

    const crop = computePortraitCoverCrop(srcW, srcH, this.portraitVerticalBias);

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    ctx.fillStyle = this.palette.mutedBgColor;
    ctx.fillRect(0, 0, size, size);

    ctx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in ctx) {
      ctx.imageSmoothingQuality = "high";
    }
    ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, size, size);
    ctx.restore();

    return canvas;
  }

  public getStats(): SpriteCacheStats {
    return {
      loadedImages: this.imageSprites.size,
      pendingImages: this.loadingUrls.size,
      failedImages: this.failedUrls.size,
      fallbackBadges: this.fallbackSprites.size,
    };
  }

  public clear(): void {
    this.imageSprites.clear();
    this.fallbackSprites.clear();
    this.loadingUrls.clear();
    this.failedUrls.clear();
  }

  public destroy(): void {
    this.destroyed = true;
    this.clear();
  }
}
