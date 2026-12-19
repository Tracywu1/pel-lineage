import { PEL_TOKENS } from "@pel/shared";

export type AvatarSpriteSource = OffscreenCanvas | HTMLCanvasElement;

export interface CircularAvatarCacheOptions {
  /** Backing pixel size of each cached circular sprite (default 96 for crisp 2x DPR up to 48px) */
  spriteSize?: number;
  /** Upward crop bias for cover-fitting portraits so tops of heads are preserved (0 = top, 0.5 = center; default 0.2) */
  portraitVerticalBias?: number;
  /** Invoked whenever an async avatar finishes rasterizing so the renderer can schedule a repaint */
  onSpriteReady?: () => void;
}

export interface AvatarCacheStats {
  loadedPhotos: number;
  pendingPhotos: number;
  failedPhotos: number;
  fallbackBadges: number;
}

const CJK_CHAR_REGEX = /[\u4e00-\u9fff]/;

const EXPLICIT_MONOGRAM_OVERRIDES: Readonly<Record<string, string>> = {
  paraboy: "PB",
};

/**
 * Derives a crisp 1–2 character monogram for players without a real photograph:
 * - CJK handles -> first CJK char (`诚c` -> `诚`, `顾居居` -> `顾`)
 * - Pure digits / 1–2 char handles -> as-is (`86` -> `86`, `33` -> `33`)
 * - Known overrides & camelCase -> initials (`Paraboy` -> `PB`, `FlowerC` -> `FC`, `SuKi` -> `SK`)
 * - General ASCII -> first 2 uppercase letters (`Order` -> `OR`, `Suk` -> `SU`)
 */
export function derivePlayerMonogram(handle: string): string {
  const cleaned = handle.trim();
  if (cleaned.length === 0) {
    return "?";
  }

  const lowerKey = cleaned.toLowerCase();
  const explicit = EXPLICIT_MONOGRAM_OVERRIDES[lowerKey];
  if (explicit) {
    return explicit;
  }

  // Prefer the first CJK character when present (e.g. `诚c` -> `诚`, `顾居居` -> `顾`)
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch && CJK_CHAR_REGEX.test(ch)) {
      return ch;
    }
  }

  // Pure numeric or very short ASCII handle (e.g. `86`, `97`, `Q9`)
  if (cleaned.length <= 2) {
    return cleaned.toUpperCase();
  }

  // Multi-word handles (space, underscore, dot, hyphen) -> first letter of first two words
  const words = cleaned.split(/[\s_.-]+/).filter((w) => w.length > 0);
  if (words.length >= 2 && words[0]?.[0] && words[1]?.[0]) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }

  // CamelCase / mixed uppercase letters (e.g. `FlowerC` -> `FC`, `SuKi` -> `SK`)
  const capitals = cleaned.match(/[A-Z]/g);
  if (capitals && capitals.length >= 2 && capitals[0] && capitals[1]) {
    return `${capitals[0]}${capitals[1]}`;
  }

  // Fallback: first 2 alphanumeric characters uppercased
  const alnum = cleaned.replace(/[^a-zA-Z0-9]/g, "");
  if (alnum.length >= 2) {
    return alnum.slice(0, 2).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function createOffscreenSurface(size: number): {
  canvas: AvatarSpriteSource;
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
 * Computes source crop rectangle for `cover` fitting with portrait head-zoom framing.
 * For tall half-body/waist-up esports cutouts (`height / width > 1.25`), zooms into the
 * centered upper head & shoulders square (`68%` width, `y = 4%`) so faces fill circular avatars sharply.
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
    // Tall half-body cutout (e.g. 360x540 or 360x650): zoom tightly onto head & upper shoulders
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
 * Pure Canvas2D offscreen circular sprite cache for 60fps player avatar rendering.
 * Rasterizes circular-clipped portrait photos and club-colored monogram fallback badges
 * ONCE onto OffscreenCanvas (or HTMLCanvasElement fallback), eliminating per-frame `ctx.clip()`.
 */
export class CircularAvatarCache {
  private readonly spriteSize: number;
  private readonly portraitVerticalBias: number;
  private readonly onSpriteReady?: () => void;

  private readonly photoSprites = new Map<string, AvatarSpriteSource>();
  private readonly loadingUrls = new Set<string>();
  private readonly failedUrls = new Set<string>();
  private readonly fallbackSprites = new Map<string, AvatarSpriteSource>();
  private destroyed = false;

  constructor(options?: CircularAvatarCacheOptions) {
    this.spriteSize = Math.max(32, Math.round(options?.spriteSize ?? 160));
    this.portraitVerticalBias = options?.portraitVerticalBias ?? 0.2;
    this.onSpriteReady = options?.onSpriteReady;
  }

  /**
   * Returns a pre-clipped circular portrait sprite if loaded; otherwise kicks off
   * a single async Image load and returns `null` until ready.
   */
  public getPhotoSprite(avatarUrl: string | null | undefined): AvatarSpriteSource | null {
    if (!avatarUrl || avatarUrl.length === 0 || this.destroyed) {
      return null;
    }
    const cached = this.photoSprites.get(avatarUrl);
    if (cached) {
      return cached;
    }
    if (this.failedUrls.has(avatarUrl) || this.loadingUrls.has(avatarUrl)) {
      return null;
    }
    if (typeof Image === "undefined") {
      return null;
    }

    this.loadingUrls.add(avatarUrl);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";

    img.onload = () => {
      this.loadingUrls.delete(avatarUrl);
      if (this.destroyed) {
        return;
      }
      const sprite = this.bakeCircularPhotoSprite(img);
      if (sprite) {
        this.photoSprites.set(avatarUrl, sprite);
        this.onSpriteReady?.();
      } else {
        this.failedUrls.add(avatarUrl);
      }
    };

    img.onerror = () => {
      this.loadingUrls.delete(avatarUrl);
      this.failedUrls.add(avatarUrl);
    };

    img.src = avatarUrl;
    return null;
  }

  /**
   * Returns a cached circular fallback badge sprite (white disc + club brandColor ring + crisp monogram).
   */
  public getFallbackBadgeSprite(
    handle: string,
    ringColor: string = PEL_TOKENS.color.inkSecondary,
  ): AvatarSpriteSource | null {
    if (this.destroyed) {
      return null;
    }
    const monogram = derivePlayerMonogram(handle);
    const key = `${monogram}::${ringColor}`;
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

    // Pure white crisp interior disc
    ctx.beginPath();
    ctx.arc(half, half, discRadius, 0, Math.PI * 2);
    ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    ctx.fill();

    // Primary club brandColor ring
    ctx.lineWidth = ringWidth;
    ctx.strokeStyle = ringColor;
    ctx.stroke();

    // Crisp centered 1-2 char monogram
    const fontSize = monogram.length === 1 ? Math.round(size * 0.44) : Math.round(size * 0.36);
    ctx.font = `800 ${fontSize}px "Inter", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
    ctx.fillText(monogram, half, half + Math.round(size * 0.03));

    this.fallbackSprites.set(key, canvas);
    return canvas;
  }

  /**
   * Convenience helper returning the circular photo sprite when ready, or the cached monogram badge.
   */
  public getNodeSprite(
    avatarUrl: string | null | undefined,
    handle: string,
    ringColor: string,
  ): { sprite: AvatarSpriteSource | null; isPhoto: boolean } {
    const photo = this.getPhotoSprite(avatarUrl);
    if (photo) {
      return { sprite: photo, isPhoto: true };
    }
    return {
      sprite: this.getFallbackBadgeSprite(handle, ringColor),
      isPhoto: false,
    };
  }

  private bakeCircularPhotoSprite(img: HTMLImageElement): AvatarSpriteSource | null {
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

    // Neutral light cool-gray backdrop for transparent PNG portraits
    ctx.fillStyle = PEL_TOKENS.color.surfaceMuted;
    ctx.fillRect(0, 0, size, size);

    ctx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in ctx) {
      ctx.imageSmoothingQuality = "high";
    }
    ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, size, size);
    ctx.restore();

    return canvas;
  }

  public getStats(): AvatarCacheStats {
    return {
      loadedPhotos: this.photoSprites.size,
      pendingPhotos: this.loadingUrls.size,
      failedPhotos: this.failedUrls.size,
      fallbackBadges: this.fallbackSprites.size,
    };
  }

  public clear(): void {
    this.photoSprites.clear();
    this.fallbackSprites.clear();
    this.loadingUrls.clear();
    this.failedUrls.clear();
  }

  public destroy(): void {
    this.destroyed = true;
    this.clear();
  }
}
