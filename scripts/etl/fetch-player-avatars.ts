import { createHash } from "node:crypto";
import { access, mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeDb,
  db,
  getTeammateGraphData,
  playerAliases,
  players,
  seasonRosters,
  transfers,
} from "@pel/db";
import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import {
  type AvatarSourceTier,
  isDomesticOrManualSource,
  loadAvatarSources,
  readLocalAvatarWidthPx,
  saveAvatarSources,
  shouldReplaceAvatarSource,
  writePlayerAvatarFile,
} from "./avatar-sources.js";
import {
  buildCommonsPortraitIndex,
  COMMONS_ALLIMAGES_PREFIXES,
  COMMONS_PORTRAIT_CATEGORIES,
  matchCommonsPortraitForPlayer,
  normalizePortraitToken,
} from "./commons-portraits.js";
import { cleanWikiLogoFilename } from "./fetch-team-logos.js";
import { extractBalancedTemplates, parseTemplateParams } from "./wikitext-parser.js";

const API_ENDPOINT = "https://liquipedia.net/pubgmobile/api.php";
const COMMONS_API_ENDPOINT = "https://liquipedia.net/commons/api.php";
const USER_AGENT = "PEL-Lineage-Research/0.1 (contact: dev@pel-lineage.local)";
const MIN_REQUEST_INTERVAL_MS = 2500;
const WIKITEXT_BATCH_SIZE = 20;
const IMAGEINFO_BATCH_SIZE = 20;
const REQUESTED_THUMB_WIDTH = 1024;
const MAX_CONSECUTIVE_THROTTLE_FAILURES = 3;
const BACKOFF_SCHEDULE_MS = [5_000, 15_000, 30_000] as const;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const CACHE_DIR = path.join(REPO_ROOT, "scripts", ".cache");
const COMMONS_POOL_CACHE_FILE = path.join(CACHE_DIR, "commons_portrait_pool.json");
const AVATARS_DIR = path.join(REPO_ROOT, "apps", "web", "public", "avatars", "players");
const MANIFEST_PATH = path.join(REPO_ROOT, "scripts", "avatar-manifest.md");

loadEnv({ path: path.join(REPO_ROOT, ".env") });

const AVATAR_RASTER_EXTS = [".png", ".jpg", ".jpeg", ".webp"] as const;

const PLACEHOLDER_AVATAR_PATTERN =
  /(placeholder|silhouette|no[\s_-]?image|default[\s_-]?(?:player|avatar)|unknown[\s_-]?player|blank|question[\s_-]?mark|pel[\s_-]?logo)/i;

interface MediaWikiRevisionPage {
  pageid?: number;
  title: string;
  missing?: boolean;
  revisions?: Array<{
    revid?: number;
    timestamp?: string;
    slots?: { main?: { content?: string } };
  }>;
}

interface MediaWikiRevisionsResponse {
  query?: {
    normalized?: Array<{ from: string; to: string }>;
    redirects?: Array<{ from: string; to: string }>;
    pages?: MediaWikiRevisionPage[];
  };
  error?: { code?: string; info?: string };
}

interface ImageInfoEntry {
  url?: string;
  thumburl?: string;
  thumbwidth?: number;
  thumbheight?: number;
  mime?: string;
  width?: number;
  height?: number;
  size?: number;
}

interface ImageInfoApiResponse {
  query?: {
    normalized?: Array<{ from: string; to: string }>;
    redirects?: Array<{ from: string; to: string }>;
    pages?: Array<{
      title: string;
      missing?: boolean;
      imageinfo?: ImageInfoEntry[];
    }>;
  };
  error?: { code?: string; info?: string };
}

interface TargetPlayer {
  id: string;
  liquipediaSlug: string;
  currentHandle: string;
  realNameZh: string | null;
  status: string;
  teammateCount: number;
  transferCount: number;
  priorityScore: number;
  inTeammateGraph: boolean;
  aliases: string[];
  franchiseIds: Set<string>;
  isHomonym: boolean;
}

interface CommonsAllImagesResponse {
  continue?: { aicontinue?: string };
  query?: {
    allimages?: Array<{ name?: string; title?: string }>;
  };
  error?: { code?: string; info?: string };
}

interface CommonsCategoryMembersResponse {
  continue?: { cmcontinue?: string };
  query?: {
    categorymembers?: Array<{ title?: string }>;
  };
  error?: { code?: string; info?: string };
}

interface AvatarManifestEntry {
  player: TargetPlayer;
  extractedFile: string | null;
  localPublicPath: string | null;
  fileSizeBytes: number;
  status: "real_avatar" | "fallback_badge";
  note: string;
}

class RateLimitAbortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitAbortError";
  }
}

export function isPlaceholderAvatarFilename(filename: string): boolean {
  return PLACEHOLDER_AVATAR_PATTERN.test(filename);
}

export interface SelectedPortraitAsset {
  readonly downloadUrl: string;
  readonly widthPx: number | null;
  readonly heightPx: number | null;
}

/**
 * Picks the sharpest asset that still fits `maxWidthPx`, and reports the geometry of what is
 * actually downloaded rather than of the untouched original.
 * MediaWiki never upscales a thumbnail, so an original narrower than `maxWidthPx` is fetched
 * at full resolution; only genuinely oversized originals fall back to the resized variant.
 */
export function selectPortraitAsset(
  info: ImageInfoEntry,
  maxWidthPx: number,
): SelectedPortraitAsset | null {
  const originalWidth = info.width ?? null;
  const originalHeight = info.height ?? null;
  if (info.url && (originalWidth === null || originalWidth <= maxWidthPx)) {
    return { downloadUrl: info.url, widthPx: originalWidth, heightPx: originalHeight };
  }
  if (info.thumburl) {
    return {
      downloadUrl: info.thumburl,
      widthPx: info.thumbwidth ?? originalWidth,
      heightPx: info.thumbheight ?? originalHeight,
    };
  }
  return info.url
    ? { downloadUrl: info.url, widthPx: originalWidth, heightPx: originalHeight }
    : null;
}

/**
 * Extracts a real player portrait filename from `{{Infobox player}}` wikitext,
 * rejecting generic Liquipedia placeholders and silhouettes.
 */
export function extractPlayerInfoboxImage(wikitext: string): string | null {
  if (!wikitext || wikitext.length === 0) {
    return null;
  }
  const templates = extractBalancedTemplates(wikitext);
  for (const tpl of templates) {
    if (tpl.name.toLowerCase() !== "infobox player") {
      continue;
    }
    const { named } = parseTemplateParams(tpl.inner);
    const candidates = [named.get("image"), named.get("image_light"), named.get("photo")];
    for (const candidate of candidates) {
      const cleaned = cleanWikiLogoFilename(candidate);
      if (cleaned && !isPlaceholderAvatarFilename(cleaned)) {
        return cleaned;
      }
    }
  }
  return null;
}

function parseCliArgs(argv: readonly string[]): {
  forceRefresh: boolean;
  refreshImages: boolean;
  limit: number | null;
} {
  let forceRefresh = false;
  let refreshImages = false;
  let limit: number | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--refresh") {
      forceRefresh = true;
      refreshImages = true;
    } else if (arg === "--refresh-images") {
      refreshImages = true;
    } else if (arg.startsWith("--limit=")) {
      const n = Number.parseInt(arg.slice("--limit=".length), 10);
      if (!Number.isNaN(n) && n > 0) {
        limit = n;
      }
    }
  }
  return { forceRefresh, refreshImages, limit };
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findExistingLocalAvatar(
  playerId: string,
): Promise<{ filePath: string; publicPath: string; sizeBytes: number } | null> {
  for (const ext of AVATAR_RASTER_EXTS) {
    const filePath = path.join(AVATARS_DIR, `${playerId}${ext}`);
    if (await fileExists(filePath)) {
      const info = await stat(filePath);
      if (info.size > 100) {
        return {
          filePath,
          publicPath: `/avatars/players/${playerId}${ext}`,
          sizeBytes: info.size,
        };
      }
    }
  }
  return null;
}

function deriveImageExt(url: string, contentType: string | null): string {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("image/png")) return ".png";
  if (ct.includes("image/webp")) return ".webp";
  if (ct.includes("image/jpeg") || ct.includes("image/jpg")) return ".jpg";
  const pathname = new URL(url).pathname.toLowerCase();
  if (pathname.endsWith(".png")) return ".png";
  if (pathname.endsWith(".webp")) return ".webp";
  if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return ".jpg";
  return ".jpg";
}

function isValidRasterImageBuffer(buf: Buffer, ext: string): boolean {
  if (buf.length < 100) {
    return false;
  }
  if (ext === ".png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === ".jpg" || ext === ".jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === ".webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

function buildPageCacheFile(title: string): string {
  const normalized = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  const hash = createHash("sha256").update(title).digest("hex").slice(0, 10);
  return path.join(CACHE_DIR, `page_${normalized || "item"}_${hash}.json`);
}

function buildImageInfoCacheFile(fileTitle: string): string {
  const hash = createHash("sha256")
    .update(`${fileTitle}::w${REQUESTED_THUMB_WIDTH}`)
    .digest("hex")
    .slice(0, 12);
  const slug = fileTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 44);
  return path.join(CACHE_DIR, `imageinfo_w${REQUESTED_THUMB_WIDTH}_${slug}_${hash}.json`);
}

class CompliantAvatarFetcher {
  private lastNetworkCallAt = 0;
  private consecutiveThrottleFailures = 0;
  public apiRequestCount = 0;
  public imageDownloadCount = 0;
  public cacheHitCount = 0;
  public abortedDueToRateLimit = false;

  constructor(private readonly forceRefresh: boolean) {}

  private async throttle(): Promise<void> {
    if (this.lastNetworkCallAt > 0) {
      const elapsed = Date.now() - this.lastNetworkCallAt;
      const waitMs = MIN_REQUEST_INTERVAL_MS - elapsed;
      if (waitMs > 0) {
        await sleep(waitMs);
      }
    }
    this.lastNetworkCallAt = Date.now();
  }

  private async fetchWithBackoff(url: URL | string, acceptHeader: string): Promise<Response> {
    for (let attempt = 0; attempt <= BACKOFF_SCHEDULE_MS.length; attempt += 1) {
      await this.throttle();
      const response = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": USER_AGENT,
          "Accept-Encoding": "gzip",
          Accept: acceptHeader,
        },
      });

      if (response.status === 429 || response.status >= 500) {
        this.consecutiveThrottleFailures += 1;
        if (this.consecutiveThrottleFailures >= MAX_CONSECUTIVE_THROTTLE_FAILURES) {
          this.abortedDueToRateLimit = true;
          throw new RateLimitAbortError(
            `Aborting to protect IP after ${this.consecutiveThrottleFailures} consecutive HTTP ${response.status} responses`,
          );
        }
        const backoffMs = BACKOFF_SCHEDULE_MS[attempt];
        if (backoffMs !== undefined) {
          console.warn(
            `[fetch-player-avatars] HTTP ${response.status}; backing off ${backoffMs}ms (attempt ${attempt + 1})...`,
          );
          await sleep(backoffMs);
          continue;
        }
        throw new Error(`HTTP ${response.status} after retries`);
      }

      this.consecutiveThrottleFailures = 0;
      return response;
    }

    throw new Error("Unexpected retry loop termination");
  }

  public async fetchPlayerWikitextsBatch(
    slugs: readonly string[],
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    const misses: string[] = [];

    for (const slug of slugs) {
      if (!this.forceRefresh) {
        try {
          const raw = await readFile(buildPageCacheFile(slug), "utf-8");
          const parsed = JSON.parse(raw) as MediaWikiRevisionsResponse;
          const page = parsed.query?.pages?.[0];
          if (page) {
            this.cacheHitCount += 1;
            result.set(
              slug,
              page.missing ? null : (page.revisions?.[0]?.slots?.main?.content ?? ""),
            );
            continue;
          }
        } catch {
          // cache miss
        }
      }
      misses.push(slug);
    }

    await mkdir(CACHE_DIR, { recursive: true });
    const totalBatches = Math.ceil(misses.length / WIKITEXT_BATCH_SIZE);

    for (let i = 0; i < misses.length; i += WIKITEXT_BATCH_SIZE) {
      const batchIdx = Math.floor(i / WIKITEXT_BATCH_SIZE) + 1;
      const chunk = misses.slice(i, i + WIKITEXT_BATCH_SIZE);
      const url = new URL(API_ENDPOINT);
      url.searchParams.set("action", "query");
      url.searchParams.set("prop", "revisions");
      url.searchParams.set("titles", chunk.join("|"));
      url.searchParams.set("redirects", "1");
      url.searchParams.set("rvprop", "content|timestamp|ids");
      url.searchParams.set("rvslots", "main");
      url.searchParams.set("format", "json");
      url.searchParams.set("formatversion", "2");

      console.log(
        `[fetch-player-avatars] Step 1/3 wikitext batch ${batchIdx}/${totalBatches} (${chunk.length} pages)...`,
      );
      this.apiRequestCount += 1;
      const response = await this.fetchWithBackoff(url, "application/json");
      if (!response.ok) {
        console.warn(`[fetch-player-avatars] Wikitext batch ${batchIdx} HTTP ${response.status}`);
        continue;
      }

      const data = (await response.json()) as MediaWikiRevisionsResponse;
      if (data.error) {
        throw new Error(`Liquipedia API error (${data.error.code}): ${data.error.info}`);
      }

      const normalizedMap = new Map<string, string>();
      for (const norm of data.query?.normalized ?? []) {
        normalizedMap.set(norm.from, norm.to);
      }
      const redirectMap = new Map<string, string>();
      for (const redir of data.query?.redirects ?? []) {
        redirectMap.set(redir.from, redir.to);
      }
      const pagesByTitle = new Map<string, MediaWikiRevisionPage>();
      for (const page of data.query?.pages ?? []) {
        pagesByTitle.set(page.title, page);
      }

      for (const requestedSlug of chunk) {
        const normalizedTitle = normalizedMap.get(requestedSlug) ?? requestedSlug;
        const redirectedTo = redirectMap.get(normalizedTitle) ?? null;
        const finalTitle = redirectedTo ?? normalizedTitle;
        const page = pagesByTitle.get(finalTitle);

        const cachePayload: MediaWikiRevisionsResponse = {
          query: {
            ...(redirectedTo ? { redirects: [{ from: normalizedTitle, to: finalTitle }] } : {}),
            pages: [page ?? { title: finalTitle, missing: true }],
          },
        };
        await writeFile(
          buildPageCacheFile(requestedSlug),
          JSON.stringify(cachePayload, null, 2),
          "utf-8",
        );

        if (!page || page.missing) {
          result.set(requestedSlug, null);
        } else {
          result.set(requestedSlug, page.revisions?.[0]?.slots?.main?.content ?? "");
        }
      }
    }

    return result;
  }

  public async fetchCommonsPortraitPool(): Promise<string[]> {
    if (!this.forceRefresh) {
      try {
        const raw = await readFile(COMMONS_POOL_CACHE_FILE, "utf-8");
        const parsed = JSON.parse(raw) as { files?: unknown };
        if (Array.isArray(parsed.files) && parsed.files.length > 0) {
          this.cacheHitCount += 1;
          return parsed.files.filter((x): x is string => typeof x === "string");
        }
      } catch {
        // cache miss
      }
    }

    await mkdir(CACHE_DIR, { recursive: true });
    const fileSet = new Set<string>();

    console.log(
      `[fetch-player-avatars] Step 1.5/3 discovering Liquipedia Commons portrait pool (${COMMONS_ALLIMAGES_PREFIXES.length} prefixes + ${COMMONS_PORTRAIT_CATEGORIES.length} categories)...`,
    );

    for (const prefix of COMMONS_ALLIMAGES_PREFIXES) {
      let aicontinue: string | undefined;
      let pages = 0;
      do {
        const url = new URL(COMMONS_API_ENDPOINT);
        url.searchParams.set("action", "query");
        url.searchParams.set("list", "allimages");
        url.searchParams.set("aiprefix", prefix);
        url.searchParams.set("ailimit", "500");
        url.searchParams.set("format", "json");
        url.searchParams.set("formatversion", "2");
        if (aicontinue) {
          url.searchParams.set("aicontinue", aicontinue);
        }
        this.apiRequestCount += 1;
        const response = await this.fetchWithBackoff(url, "application/json");
        if (!response.ok) {
          console.warn(
            `[fetch-player-avatars] Commons allimages prefix=${prefix} HTTP ${response.status}`,
          );
          break;
        }
        const data = (await response.json()) as CommonsAllImagesResponse;
        for (const item of data.query?.allimages ?? []) {
          const name = item.name ?? item.title?.replace(/^File:/i, "");
          if (name) fileSet.add(name);
        }
        aicontinue = data.continue?.aicontinue;
        pages += 1;
      } while (aicontinue && pages < 3);
    }

    for (const category of COMMONS_PORTRAIT_CATEGORIES) {
      let cmcontinue: string | undefined;
      let pages = 0;
      do {
        const url = new URL(COMMONS_API_ENDPOINT);
        url.searchParams.set("action", "query");
        url.searchParams.set("list", "categorymembers");
        url.searchParams.set("cmtitle", category);
        url.searchParams.set("cmtype", "file");
        url.searchParams.set("cmlimit", "500");
        url.searchParams.set("format", "json");
        url.searchParams.set("formatversion", "2");
        if (cmcontinue) {
          url.searchParams.set("cmcontinue", cmcontinue);
        }
        this.apiRequestCount += 1;
        const response = await this.fetchWithBackoff(url, "application/json");
        if (!response.ok) {
          console.warn(
            `[fetch-player-avatars] Commons category=${category} HTTP ${response.status}`,
          );
          break;
        }
        const data = (await response.json()) as CommonsCategoryMembersResponse;
        for (const item of data.query?.categorymembers ?? []) {
          const name = item.title?.replace(/^File:/i, "");
          if (name) fileSet.add(name);
        }
        cmcontinue = data.continue?.cmcontinue;
        pages += 1;
      } while (cmcontinue && pages < 3);
    }

    const files = [...fileSet].sort((a, b) => a.localeCompare(b));
    await writeFile(
      COMMONS_POOL_CACHE_FILE,
      JSON.stringify({ updatedAt: new Date().toISOString(), count: files.length, files }, null, 2),
      "utf-8",
    );
    console.log(`[fetch-player-avatars] Cached ${files.length} raw Commons filenames.`);
    return files;
  }

  public async resolveImageInfoBatch(
    filenames: readonly string[],
    endpoint: string = API_ENDPOINT,
  ): Promise<Map<string, ImageInfoEntry | null>> {
    const result = new Map<string, ImageInfoEntry | null>();
    const misses: string[] = [];

    for (const filename of filenames) {
      const fileTitle = `File:${filename}`;
      if (!this.forceRefresh) {
        try {
          const raw = await readFile(buildImageInfoCacheFile(fileTitle), "utf-8");
          const cached = JSON.parse(raw) as { imageinfo: ImageInfoEntry | null };
          this.cacheHitCount += 1;
          result.set(filename, cached.imageinfo);
          continue;
        } catch {
          // cache miss
        }
      }
      misses.push(filename);
    }

    await mkdir(CACHE_DIR, { recursive: true });
    const totalBatches = Math.ceil(misses.length / IMAGEINFO_BATCH_SIZE);

    for (let i = 0; i < misses.length; i += IMAGEINFO_BATCH_SIZE) {
      const batchIdx = Math.floor(i / IMAGEINFO_BATCH_SIZE) + 1;
      const chunk = misses.slice(i, i + IMAGEINFO_BATCH_SIZE);
      const url = new URL(endpoint);
      url.searchParams.set("action", "query");
      url.searchParams.set("prop", "imageinfo");
      url.searchParams.set("iiprop", "url|mime|size");
      url.searchParams.set("iiurlwidth", String(REQUESTED_THUMB_WIDTH));
      url.searchParams.set("redirects", "1");
      url.searchParams.set("format", "json");
      url.searchParams.set("formatversion", "2");
      url.searchParams.set("titles", chunk.map((f) => `File:${f}`).join("|"));

      console.log(
        `[fetch-player-avatars] Step 2/3 imageinfo batch ${batchIdx}/${totalBatches} (${chunk.length} files)...`,
      );
      this.apiRequestCount += 1;
      const response = await this.fetchWithBackoff(url, "application/json");
      if (!response.ok) {
        console.warn(`[fetch-player-avatars] Imageinfo batch ${batchIdx} HTTP ${response.status}`);
        continue;
      }

      const data = (await response.json()) as ImageInfoApiResponse;
      if (data.error) {
        throw new Error(`Liquipedia API error (${data.error.code}): ${data.error.info}`);
      }

      const normalizedMap = new Map<string, string>();
      for (const norm of data.query?.normalized ?? []) {
        normalizedMap.set(norm.from, norm.to);
      }
      const redirectMap = new Map<string, string>();
      for (const redir of data.query?.redirects ?? []) {
        redirectMap.set(redir.from, redir.to);
      }
      const pagesByTitle = new Map<string, { imageinfo?: ImageInfoEntry[] }>();
      for (const page of data.query?.pages ?? []) {
        pagesByTitle.set(page.title, page);
      }

      for (const filename of chunk) {
        const requestedTitle = `File:${filename}`;
        const normalizedTitle = normalizedMap.get(requestedTitle) ?? requestedTitle;
        const redirectedTitle = redirectMap.get(normalizedTitle) ?? normalizedTitle;
        const page = pagesByTitle.get(redirectedTitle);
        const info = page?.imageinfo?.[0] ?? null;

        await writeFile(
          buildImageInfoCacheFile(requestedTitle),
          JSON.stringify(
            { requestedTitle, resolvedTitle: redirectedTitle, imageinfo: info },
            null,
            2,
          ),
          "utf-8",
        );
        result.set(filename, info);
      }
    }

    return result;
  }

  public async downloadAvatarImage(imageUrl: string): Promise<{ buffer: Buffer; ext: string }> {
    this.imageDownloadCount += 1;
    const response = await this.fetchWithBackoff(
      imageUrl,
      "image/png,image/jpeg,image/webp,image/*,*/*;q=0.8",
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} downloading ${imageUrl}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const ext = deriveImageExt(imageUrl, response.headers.get("content-type"));
    if (!isValidRasterImageBuffer(buffer, ext)) {
      throw new Error(`Invalid raster image payload (${ext}, ${buffer.length} bytes)`);
    }
    return { buffer, ext };
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function buildAvatarManifestMarkdown(params: {
  entries: readonly AvatarManifestEntry[];
  teammateGraphTotal: number;
  apiRequests: number;
  imageDownloads: number;
  cacheHits: number;
  abortedDueToRateLimit: boolean;
}): string {
  const total = params.entries.length;
  const realCount = params.entries.filter((e) => e.status === "real_avatar").length;
  const fallbackCount = total - realCount;
  const coveragePct = total > 0 ? ((realCount / total) * 100).toFixed(1) : "0.0";

  const graphEntries = params.entries.filter((e) => e.player.inTeammateGraph);
  const graphRealCount = graphEntries.filter((e) => e.status === "real_avatar").length;
  const graphCoveragePct =
    graphEntries.length > 0 ? ((graphRealCount / graphEntries.length) * 100).toFixed(1) : "0.0";

  const lines: string[] = [
    "# PEL Lineage 选手真实官方头像本地化资产清单（Avatar Manifest）",
    "",
    `- **生成时间**：\`${new Date().toISOString()}\``,
    `- **总覆盖统计**：目标活跃/共事图选手 \`${total}\` 人 — 命中真实官方头像 **\`${realCount}\` 人（\`${coveragePct}%\`）**，俱乐部色环缩写徽标兜底 \`${fallbackCount}\` 人`,
    `- **共事图谱选手覆盖**：共事图谱 \`${params.teammateGraphTotal}\` 人中命中真实头像 **\`${graphRealCount}\` 人（\`${graphCoveragePct}%\`）**`,
    `- **合规限频网络统计**：MediaWiki \`action=query\` 批请求 \`${params.apiRequests}\` 次、图片下载 \`${params.imageDownloads}\` 次、本地缓存命中 \`${params.cacheHits}\` 次${params.abortedDueToRateLimit ? "（⚠️ 触发 429 保护安全中止）" : ""}`,
    "",
    "## 前 30 名核心选手头像状态清单（按 `teammateCount + transferCount` 降序）",
    "",
    "| # | 选手 | 实名 | 共事队友 | 转会数 | Liquipedia `File:` | 本地静态路径 | 大小 | 状态 | 备注 |",
    "| :---: | :--- | :--- | :---: | :---: | :--- | :--- | :---: | :---: | :--- |",
  ];

  params.entries.slice(0, 30).forEach((entry, idx) => {
    const fileCol = entry.extractedFile ? `\`${entry.extractedFile}\`` : "_无照片_";
    const localCol = entry.localPublicPath ? `\`${entry.localPublicPath}\`` : "_兜底缩写徽标_";
    const sizeCol = entry.fileSizeBytes > 0 ? formatBytes(entry.fileSizeBytes) : "-";
    const badge = entry.status === "real_avatar" ? "✅ `real_avatar`" : "⚪ `fallback_badge`";
    lines.push(
      `| ${idx + 1} | **${entry.player.currentHandle}** | ${entry.player.realNameZh ?? "-"} | ${entry.player.teammateCount} | ${entry.player.transferCount} | ${fileCol} | ${localCol} | ${sizeCol} | ${badge} | ${entry.note} |`,
    );
  });

  lines.push("");
  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const { forceRefresh, refreshImages, limit } = parseCliArgs(process.argv.slice(2));
  await mkdir(AVATARS_DIR, { recursive: true });

  console.log(
    `[fetch-player-avatars] Loading target players from DB (refresh=${forceRefresh}, refreshImages=${refreshImages}, thumbWidth=${REQUESTED_THUMB_WIDTH}px, limit=${limit ?? "all"})...`,
  );

  const [teammateGraph, allPlayers, allTransfers, allAliases, allRosters] = await Promise.all([
    getTeammateGraphData(),
    db.select().from(players),
    db
      .select({
        playerId: transfers.playerId,
        fromFranchiseId: transfers.fromFranchiseId,
        toFranchiseId: transfers.toFranchiseId,
      })
      .from(transfers),
    db.select().from(playerAliases),
    db
      .select({ playerId: seasonRosters.playerId, franchiseId: seasonRosters.franchiseId })
      .from(seasonRosters),
  ]);

  const teammateCountById = new Map<string, number>();
  for (const node of teammateGraph.nodes) {
    teammateCountById.set(node.id, node.teammateCount);
  }
  const transferCountById = new Map<string, number>();
  const franchiseIdsByPlayer = new Map<string, Set<string>>();
  const addFranchise = (playerId: string, franchiseId: string | null) => {
    if (!franchiseId) return;
    let set = franchiseIdsByPlayer.get(playerId);
    if (!set) {
      set = new Set<string>();
      franchiseIdsByPlayer.set(playerId, set);
    }
    set.add(franchiseId);
  };

  for (const p of allPlayers) {
    addFranchise(p.id, p.currentFranchiseId);
  }
  for (const tr of allTransfers) {
    transferCountById.set(tr.playerId, (transferCountById.get(tr.playerId) ?? 0) + 1);
    addFranchise(tr.playerId, tr.fromFranchiseId);
    addFranchise(tr.playerId, tr.toFranchiseId);
  }
  for (const r of allRosters) {
    addFranchise(r.playerId, r.franchiseId);
  }

  const aliasesByPlayer = new Map<string, string[]>();
  for (const al of allAliases) {
    // Exclude real names / pinyin to avoid false-positive filename collisions
    if (al.aliasType === "real_name_zh" || al.aliasType === "real_name_pinyin") {
      continue;
    }
    const list = aliasesByPlayer.get(al.playerId) ?? [];
    list.push(al.alias);
    aliasesByPlayer.set(al.playerId, list);
  }

  // Detect base handle homonyms across DB (e.g. multiple "Ydd" players)
  const baseHandleCounts = new Map<string, number>();
  for (const p of allPlayers) {
    const hKey = normalizePortraitToken(p.currentHandle);
    const sKey = normalizePortraitToken(p.liquipediaSlug);
    if (hKey) baseHandleCounts.set(hKey, (baseHandleCounts.get(hKey) ?? 0) + 1);
    if (sKey && sKey !== hKey) baseHandleCounts.set(sKey, (baseHandleCounts.get(sKey) ?? 0) + 1);
  }

  // Target ALL DB players (sorted by teammateCount + transferCount DESC)
  const targetPlayers: TargetPlayer[] = allPlayers
    .map((p) => {
      const teammateCount = teammateCountById.get(p.id) ?? 0;
      const transferCount = transferCountById.get(p.id) ?? 0;
      const hKey = normalizePortraitToken(p.currentHandle);
      const sKey = normalizePortraitToken(p.liquipediaSlug);
      const isHomonym =
        (hKey.length > 0 && (baseHandleCounts.get(hKey) ?? 0) > 1) ||
        (sKey.length > 0 && (baseHandleCounts.get(sKey) ?? 0) > 1);
      return {
        id: p.id,
        liquipediaSlug: p.liquipediaSlug,
        currentHandle: p.currentHandle,
        realNameZh: p.realNameZh ?? null,
        status: p.status,
        teammateCount,
        transferCount,
        priorityScore: teammateCount + transferCount + (p.status === "active" ? 10 : 0),
        inTeammateGraph: teammateCountById.has(p.id),
        aliases: aliasesByPlayer.get(p.id) ?? [],
        franchiseIds: franchiseIdsByPlayer.get(p.id) ?? new Set<string>(),
        isHomonym,
      };
    })
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) {
        return b.priorityScore - a.priorityScore;
      }
      if (b.teammateCount !== a.teammateCount) {
        return b.teammateCount - a.teammateCount;
      }
      return a.currentHandle.localeCompare(b.currentHandle);
    });

  const scopedTargets = limit !== null ? targetPlayers.slice(0, limit) : targetPlayers;
  console.log(
    `[fetch-player-avatars] Targeting ${scopedTargets.length} DB players (${teammateGraph.nodes.length} in teammate graph)...`,
  );

  const avatarSources = await loadAvatarSources();
  const protectedPlayerIds = new Set<string>();
  const existingLocalByPlayerId = new Map<
    string,
    { filePath: string; publicPath: string; sizeBytes: number }
  >();

  for (const p of scopedTargets) {
    const existing = await findExistingLocalAvatar(p.id);
    if (existing) {
      existingLocalByPlayerId.set(p.id, existing);
      const src = avatarSources[p.id];
      if (src && isDomesticOrManualSource(src.source)) {
        protectedPlayerIds.add(p.id);
      }
    }
  }
  console.log(
    `[fetch-player-avatars] Protected domestic/manual portraits: ${protectedPlayerIds.size} (strictly preserved, Liquipedia fallback only for remaining players).`,
  );

  const fetcher = new CompliantAvatarFetcher(forceRefresh);
  const extractedFileByPlayerId = new Map<
    string,
    { filename: string; tier: AvatarSourceTier } | null
  >();
  const uniqueInfoboxFiles = new Set<string>();
  const uniqueCommonsFiles = new Set<string>();

  try {
    // Stage 1: Batch fetch player page wikitext for non-protected players without reusable local avatar
    const playersNeedingDiscovery = scopedTargets.filter((p) => {
      if (protectedPlayerIds.has(p.id)) {
        return false;
      }
      if (!forceRefresh && !refreshImages && existingLocalByPlayerId.has(p.id)) {
        return false;
      }
      return true;
    });

    const uniqueSlugs = [...new Set(playersNeedingDiscovery.map((p) => p.liquipediaSlug))];
    const wikitextBySlug = await fetcher.fetchPlayerWikitextsBatch(uniqueSlugs);

    const missingAfterInfobox: TargetPlayer[] = [];
    for (const p of playersNeedingDiscovery) {
      const wt = wikitextBySlug.get(p.liquipediaSlug) ?? null;
      const imageFile = wt ? extractPlayerInfoboxImage(wt) : null;
      if (imageFile) {
        extractedFileByPlayerId.set(p.id, { filename: imageFile, tier: "liquipedia_infobox" });
        uniqueInfoboxFiles.add(imageFile);
      } else {
        extractedFileByPlayerId.set(p.id, null);
        missingAfterInfobox.push(p);
      }
    }

    console.log(
      `[fetch-player-avatars] Stage 1 (Infobox) complete: ${uniqueInfoboxFiles.size} unique real portrait files found; ${missingAfterInfobox.length} players proceeding to Stage 2 (Commons).`,
    );

    // Stage 2: Liquipedia Commons portrait discovery (strict PEL/PUBGM + club-history matching)
    if (missingAfterInfobox.length > 0) {
      const rawCommonsFiles = await fetcher.fetchCommonsPortraitPool();
      const commonsIndex = buildCommonsPortraitIndex(rawCommonsFiles);
      let commonsMatchedCount = 0;

      for (const p of missingAfterInfobox) {
        const match = matchCommonsPortraitForPlayer(
          {
            id: p.id,
            currentHandle: p.currentHandle,
            liquipediaSlug: p.liquipediaSlug,
            aliases: p.aliases,
            franchiseIds: p.franchiseIds,
            isHomonym: p.isHomonym,
          },
          commonsIndex,
        );
        if (match) {
          extractedFileByPlayerId.set(p.id, {
            filename: match.filename,
            tier: "liquipedia_commons",
          });
          uniqueCommonsFiles.add(match.filename);
          commonsMatchedCount += 1;
        }
      }

      console.log(
        `[fetch-player-avatars] Stage 2 (Commons) complete: indexed ${commonsIndex.files.length} valid PUBGM portrait files, matched ${commonsMatchedCount} additional player(s).`,
      );
    }

    // Step 2: Batch resolve 480px imageinfo URLs (pubgmobile for Infobox, commons for Commons)
    const infoboxInfoMap = await fetcher.resolveImageInfoBatch(
      [...uniqueInfoboxFiles],
      API_ENDPOINT,
    );
    const commonsInfoMap = await fetcher.resolveImageInfoBatch(
      [...uniqueCommonsFiles],
      COMMONS_API_ENDPOINT,
    );

    // Step 3: Download real portraits locally to apps/web/public/avatars/players/<player_id>.<ext>
    // Respect domestic-first priority: NEVER overwrite `manual_*` or `cn_*` portraits!
    const manifestEntries: AvatarManifestEntry[] = [];
    let rateLimited = false;

    for (let i = 0; i < scopedTargets.length; i += 1) {
      const player = scopedTargets[i];
      if (!player) continue;
      const extracted = extractedFileByPlayerId.get(player.id) ?? null;
      const extractedFile = extracted?.filename ?? null;
      const incomingTier: AvatarSourceTier = extracted?.tier ?? "liquipedia_infobox";
      const existingSource = avatarSources[player.id];
      const existing = existingLocalByPlayerId.get(player.id) ?? null;

      const info = extractedFile
        ? incomingTier === "liquipedia_commons"
          ? (commonsInfoMap.get(extractedFile) ?? infoboxInfoMap.get(extractedFile) ?? null)
          : (infoboxInfoMap.get(extractedFile) ?? commonsInfoMap.get(extractedFile) ?? null)
        : null;
      const selected = info ? selectPortraitAsset(info, REQUESTED_THUMB_WIDTH) : null;
      const downloadUrl = selected?.downloadUrl ?? null;

      // Protect domestic/manual portraits even when `--refresh` or `--refresh-images` is passed.
      // Provenance rank may not pin a sub-HD thumbnail against a genuinely sharper candidate.
      if (
        existing &&
        existingSource &&
        isDomesticOrManualSource(existingSource.source) &&
        !shouldReplaceAvatarSource(existingSource.source, incomingTier, {
          existingWidthPx:
            (await readLocalAvatarWidthPx(existing.filePath)) ?? existingSource.width,
          incomingWidthPx: selected?.widthPx ?? null,
        })
      ) {
        manifestEntries.push({
          player,
          extractedFile: existingSource.originTitle ?? extractedFile,
          localPublicPath: existing.publicPath,
          fileSizeBytes: existing.sizeBytes,
          status: "real_avatar",
          note: `保留高优先级国内/手工头像（${existingSource.source}，Liquipedia 仅兜底）`,
        });
        continue;
      }

      // Reuse already downloaded local file when not forcing refresh
      if (!forceRefresh && !refreshImages && existing) {
        manifestEntries.push({
          player,
          extractedFile: existingSource?.originTitle ?? extractedFile,
          localPublicPath: existing.publicPath,
          fileSizeBytes: existing.sizeBytes,
          status: "real_avatar",
          note: `本地已存在真实头像（${existingSource?.source ?? "cached"}，跳过重复下载）`,
        });
        continue;
      }

      if (!extractedFile || !downloadUrl || rateLimited) {
        manifestEntries.push({
          player,
          extractedFile,
          localPublicPath: null,
          fileSizeBytes: 0,
          status: "fallback_badge",
          note: rateLimited
            ? "触发限频保护中止，使用兜底徽标"
            : extractedFile
              ? "imageinfo 未返回有效缩略图 URL"
              : "Liquipedia 词条与 Commons 均无匹配照片",
        });
        continue;
      }

      try {
        console.log(
          `[fetch-player-avatars] Step 3/3 (${i + 1}/${scopedTargets.length}) downloading [${incomingTier}] ${player.currentHandle} <- ${extractedFile}`,
        );
        const { buffer, ext } = await fetcher.downloadAvatarImage(downloadUrl);
        const validExt =
          ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp" ? ext : ".jpg";
        const { publicPath } = await writePlayerAvatarFile(player.id, validExt, buffer);
        avatarSources[player.id] = {
          playerId: player.id,
          handle: player.currentHandle,
          source: incomingTier,
          localPublicPath: publicPath,
          originTitle: extractedFile,
          originUrl: downloadUrl,
          width: selected?.widthPx ?? null,
          height: selected?.heightPx ?? null,
          fileSizeBytes: buffer.length,
          updatedAt: new Date().toISOString(),
        };
        manifestEntries.push({
          player,
          extractedFile,
          localPublicPath: publicPath,
          fileSizeBytes: buffer.length,
          status: "real_avatar",
          note: `已下载（${incomingTier}，${selected?.widthPx ?? "?"}×${selected?.heightPx ?? "?"} ${validExt.slice(1)}）`,
        });
      } catch (err) {
        if (err instanceof RateLimitAbortError) {
          console.error(`[fetch-player-avatars] ${err.message}`);
          rateLimited = true;
        } else {
          console.warn(
            `[fetch-player-avatars] Failed ${player.currentHandle}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        manifestEntries.push({
          player,
          extractedFile,
          localPublicPath: null,
          fileSizeBytes: 0,
          status: "fallback_badge",
          note: `下载失败，使用兜底徽标（${err instanceof Error ? err.message.slice(0, 60) : "unknown"}）`,
        });
      }
    }

    // Cleanup orphan avatar files whose playerId no longer exists in PostgreSQL players
    const validPlayerIdSet = new Set(allPlayers.map((p) => p.id));
    let removedOrphanFiles = 0;
    const dirFiles = await readdir(AVATARS_DIR);
    for (const fileName of dirFiles) {
      const ext = path.extname(fileName).toLowerCase();
      if (!AVATAR_RASTER_EXTS.includes(ext as (typeof AVATAR_RASTER_EXTS)[number])) {
        continue;
      }
      const baseId = fileName.slice(0, -ext.length);
      if (!validPlayerIdSet.has(baseId)) {
        await unlink(path.join(AVATARS_DIR, fileName));
        delete avatarSources[baseId];
        removedOrphanFiles += 1;
      }
    }
    for (const key of Object.keys(avatarSources)) {
      if (!validPlayerIdSet.has(key)) {
        delete avatarSources[key];
      }
    }
    if (removedOrphanFiles > 0) {
      console.log(
        `[fetch-player-avatars] Cleaned up ${removedOrphanFiles} stale orphan avatar file(s) from ${AVATARS_DIR}.`,
      );
    }

    await saveAvatarSources(avatarSources);

    // Write matched avatar URLs back to PostgreSQL players.avatar_url
    let updatedDbCount = 0;
    for (const entry of manifestEntries) {
      await db
        .update(players)
        .set({ avatarUrl: entry.localPublicPath })
        .where(eq(players.id, entry.player.id));
      if (entry.localPublicPath) {
        updatedDbCount += 1;
      }
    }

    const manifestMd = buildAvatarManifestMarkdown({
      entries: manifestEntries,
      teammateGraphTotal: teammateGraph.nodes.length,
      apiRequests: fetcher.apiRequestCount,
      imageDownloads: fetcher.imageDownloadCount,
      cacheHits: fetcher.cacheHitCount,
      abortedDueToRateLimit: fetcher.abortedDueToRateLimit,
    });
    await writeFile(MANIFEST_PATH, manifestMd, "utf-8");

    console.log(
      `[fetch-player-avatars] Done! Real avatars synced to DB: ${updatedDbCount}/${manifestEntries.length}. Manifest written to ${MANIFEST_PATH}`,
    );
  } catch (err) {
    if (err instanceof RateLimitAbortError) {
      console.error(`[fetch-player-avatars] Safely stopped due to rate limit: ${err.message}`);
    } else {
      throw err;
    }
  }
}

const isMainModule =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  main()
    .catch((err: unknown) => {
      console.error("[fetch-player-avatars] Fatal error:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb();
    });
}
