import { access, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

export const AVATARS_PUBLIC_DIR = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "avatars",
  "players",
);
export const AVATAR_SOURCES_PATH = path.join(REPO_ROOT, "scripts", "etl", "avatar-sources.json");
export const AVATAR_RASTER_EXTS = [".png", ".jpg", ".jpeg", ".webp"] as const;

export type AvatarRasterExt = (typeof AVATAR_RASTER_EXTS)[number];

/**
 * Strictly ordered portrait source priority:
 * Domestic HD studio portraits ALWAYS outrank Liquipedia fallback assets.
 */
export type AvatarSourceTier =
  | "manual_inbox"
  | "manual_url"
  | "cn_official"
  | "cn_baike"
  | "liquipedia_infobox"
  | "liquipedia_commons";

export const AVATAR_SOURCE_RANK: Readonly<Record<AvatarSourceTier, number>> = {
  manual_inbox: 100,
  manual_url: 95,
  cn_official: 80,
  cn_baike: 70,
  liquipedia_infobox: 40,
  liquipedia_commons: 30,
};

export interface AvatarSourceRecord {
  playerId: string;
  handle: string;
  source: AvatarSourceTier;
  localPublicPath: string;
  originTitle: string | null;
  originUrl: string | null;
  width: number | null;
  height: number | null;
  fileSizeBytes: number;
  updatedAt: string;
}

export type AvatarSourceRegistry = Record<string, AvatarSourceRecord>;

export function isDomesticOrManualSource(source: AvatarSourceTier | null | undefined): boolean {
  if (!source) return false;
  return AVATAR_SOURCE_RANK[source] >= AVATAR_SOURCE_RANK.cn_baike;
}

/**
 * Returns true when `incoming` is allowed to replace an existing local avatar of tier `existing`.
 * - Higher-rank sources always replace lower-rank sources (e.g. `cn_baike` replaces `liquipedia_*`).
 * - Lower-rank sources NEVER replace higher-rank sources (e.g. `liquipedia_*` never replaces `cn_*` or `manual_*`).
 * - Same-rank sources only replace when `allowSameTierRefresh` is true.
 * - `force` bypasses rank protection for manual re-runs.
 */
export function shouldReplaceAvatarSource(
  existing: AvatarSourceTier | null | undefined,
  incoming: AvatarSourceTier,
  options?: { allowSameTierRefresh?: boolean; force?: boolean },
): boolean {
  if (!existing) {
    return true;
  }
  if (options?.force) {
    return true;
  }
  const existingRank = AVATAR_SOURCE_RANK[existing];
  const incomingRank = AVATAR_SOURCE_RANK[incoming];
  if (incomingRank > existingRank) {
    return true;
  }
  if (incomingRank === existingRank) {
    return Boolean(options?.allowSameTierRefresh);
  }
  return false;
}

export function deriveImageExt(urlOrPath: string, contentType: string | null): AvatarRasterExt {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("image/png")) return ".png";
  if (ct.includes("image/webp")) return ".webp";
  if (ct.includes("image/jpeg") || ct.includes("image/jpg")) return ".jpg";

  let pathname = urlOrPath.toLowerCase();
  try {
    if (/^https?:\/\//i.test(urlOrPath)) {
      pathname = new URL(urlOrPath).pathname.toLowerCase();
    }
  } catch {
    // keep raw path
  }
  if (pathname.endsWith(".png")) return ".png";
  if (pathname.endsWith(".webp")) return ".webp";
  if (pathname.endsWith(".jpeg")) return ".jpeg";
  if (pathname.endsWith(".jpg")) return ".jpg";
  return ".jpg";
}

export function detectRasterExtFromBuffer(buf: Buffer): AvatarRasterExt | null {
  if (buf.length < 100) {
    return null;
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return ".png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return ".jpg";
  }
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  return null;
}

export function isValidRasterImageBuffer(buf: Buffer, ext: string): boolean {
  const detected = detectRasterExtFromBuffer(buf);
  if (!detected) return false;
  if (ext === ".jpeg") return detected === ".jpg";
  return detected === ext;
}

export async function findExistingLocalAvatar(
  playerId: string,
  avatarsDir = AVATARS_PUBLIC_DIR,
): Promise<{
  filePath: string;
  publicPath: string;
  ext: AvatarRasterExt;
  sizeBytes: number;
} | null> {
  for (const ext of AVATAR_RASTER_EXTS) {
    const filePath = path.join(avatarsDir, `${playerId}${ext}`);
    try {
      await access(filePath);
      const info = await stat(filePath);
      if (info.size > 100) {
        return {
          filePath,
          publicPath: `/avatars/players/${playerId}${ext}`,
          ext,
          sizeBytes: info.size,
        };
      }
    } catch {
      // not found
    }
  }
  return null;
}

/**
 * Atomically writes `<playerId><ext>` and removes any stale sibling extensions
 * (e.g. deletes `<playerId>.png` when upgrading to `<playerId>.jpg`) so `pnpm db:seed`
 * always resolves the latest higher-priority portrait.
 */
export async function writePlayerAvatarFile(
  playerId: string,
  ext: AvatarRasterExt,
  buffer: Buffer,
  avatarsDir = AVATARS_PUBLIC_DIR,
): Promise<{ filePath: string; publicPath: string }> {
  await mkdir(avatarsDir, { recursive: true });
  const targetPath = path.join(avatarsDir, `${playerId}${ext}`);
  await writeFile(targetPath, buffer);

  for (const candidateExt of AVATAR_RASTER_EXTS) {
    if (candidateExt === ext) continue;
    const stalePath = path.join(avatarsDir, `${playerId}${candidateExt}`);
    try {
      await unlink(stalePath);
    } catch {
      // sibling does not exist
    }
  }

  return {
    filePath: targetPath,
    publicPath: `/avatars/players/${playerId}${ext}`,
  };
}

export async function loadAvatarSources(
  sourcesPath = AVATAR_SOURCES_PATH,
): Promise<AvatarSourceRegistry> {
  try {
    const raw = await readFile(sourcesPath, "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as AvatarSourceRegistry;
    }
    return {};
  } catch {
    return {};
  }
}

export async function saveAvatarSources(
  registry: AvatarSourceRegistry,
  sourcesPath = AVATAR_SOURCES_PATH,
): Promise<void> {
  const sortedKeys = Object.keys(registry).sort();
  const ordered: AvatarSourceRegistry = {};
  for (const key of sortedKeys) {
    const entry = registry[key];
    if (entry) {
      ordered[key] = entry;
    }
  }
  await mkdir(path.dirname(sourcesPath), { recursive: true });
  await writeFile(sourcesPath, `${JSON.stringify(ordered, null, 2)}\n`, "utf-8");
}
