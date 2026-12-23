/**
 * Database-free HD avatar re-grab.
 *
 * `fetch-cn-avatars.ts` and `fetch-player-avatars.ts` both read their roster from PostgreSQL. This
 * pipeline reads the committed static snapshot instead, so HD portraits can be refreshed on a plain
 * checkout, and it drives every available portrait source in one pass:
 *
 *   1. Tencent official match center  -> `game.gtimg.cn/.../match_data/player/<uid>.png` (400x400)
 *   2. Baidu Baike lemma card         -> domestic studio portrait (often 690-1024px)
 *   3. Liquipedia commons pool + page images -> original-resolution fallback for anyone left uncovered
 *
 * Tencent's current-season asset (`res.hpjyesport.qq.com/hpjy/static/image/player/default/`) is
 * intrinsically 100x100 and CDN `imageMogr2` requests only stretch it, so the legacy match-center
 * path is the one that carries real detail; both are keyed by the same numeric player uid.
 *
 * Every candidate carries its provenance tier, and ranking is **official first**: a Tencent headshot at
 * or above the HD floor beats a Baidu Baike or Liquipedia portrait regardless of pixel width, and other
 * domestic HD beats Liquipedia. Only inside a group does width decide, and a sub-HD candidate can never
 * outrank a sharper one, so nothing gets blurrier in the pursuit of provenance. The avatar already on
 * disk competes as a peer candidate under the same rules, and manual uploads (`manual_*`) are never
 * touched. Downloads are verified against the raster header and fall through to the next candidate on
 * 404 or undersize.
 *
 * Usage:
 *   pnpm avatars:hd                      # every snapshot player
 *   pnpm avatars:hd --skip-hd-done       # only players not already at >= 800px
 *   pnpm avatars:hd --phase=official|liquipedia|baike|all
 *   pnpm avatars:hd --no-harvest         # reuse cached gp JSON, skip the headless capture
 *   pnpm avatars:hd --dry-run
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AVATAR_SOURCE_RANK,
  type AvatarSourceRegistry,
  type AvatarSourceTier,
  detectRasterExtFromBuffer,
  isDomesticOrManualSource,
  loadAvatarSources,
  readRasterDimensions,
  saveAvatarSources,
  writePlayerAvatarFile,
} from "./avatar-sources.js";
import {
  buildCommonsPortraitIndex,
  COMMONS_ALLIMAGES_PREFIXES,
  COMMONS_PORTRAIT_CATEGORIES,
  type CommonsPortraitIndex,
  matchCommonsPortraitForPlayer,
  normalizePortraitToken,
  parseCommonsPortraitFilename,
} from "./commons-portraits.js";
import {
  type BaikeLemmaCardResponse,
  buildBosPortraitDownloadUrls,
  buildPlayerLookupIndex,
  type CandidatePlayer,
  extractTencentPlayerPortraits,
  isVerifiedPelBaikeCard,
  matchKeyToUniquePlayer,
} from "./fetch-cn-avatars.js";
import { type GpHarvestSnapshot, harvestGpOfficialJson } from "./fetch-gp-official-json.js";
import { loadOfficialRosterSweep, sweepOfficialRosters } from "./fetch-gp-roster-api.js";
import { isPlaceholderAvatarFilename, selectPortraitAsset } from "./fetch-player-avatars.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

const WIKI_API = "https://liquipedia.net/pubgmobile/api.php";
const COMMONS_API = "https://liquipedia.net/commons/api.php";
const BAIKE_API = "https://baike.baidu.com/api/openapi/BaikeLemmaCardApi";
const BAIKE_APPID = "379020";
/** Legacy PEL match-center CDN: the same uid, but a genuine 400x400 studio headshot. */
const TENCENT_LEGACY_PLAYER_BASE =
  "https://game.gtimg.cn/images/gp/act/a20210207match_data/player/";
const USER_AGENT = "PEL-Lineage-Avatars/0.2 (contact: dev@pel-lineage.local)";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";
const WIKI_INTERVAL_MS = 2500;
const BAIKE_INTERVAL_MS = 900;
const WIKI_BATCH = 20;
const LIST_LIMIT = 500;
const MAX_CANDIDATES_PER_SOURCE = 3;
const MAX_ORIGINAL_WIDTH_PX = 1024;
/** Official legacy headshots are 400x400; anything narrower is a stretched thumbnail. */
const TENCENT_LEGACY_WIDTH_PX = 400;
const MIN_HD_WIDTH_PX = 320;
/** Domestic portraits only outrank overseas ones once they are actually sharp (official = 400x400). */
const DOMESTIC_HD_FLOOR_PX = 400;
const MAX_BYTES_PER_AVATAR = 900_000;
const DOWNLOAD_CONCURRENCY = 4;
/** Checkpoint cadence for an interruption-prone multi-thousand-request pass. */
const FLUSH_EVERY = 20;
const REQUEST_TIMEOUT_MS = 25_000;

const AVATARS_DIR = path.join(REPO_ROOT, "apps", "web", "public", "avatars", "players");
const SNAPSHOT_DIR = path.join(REPO_ROOT, "apps", "web", "src", "data", "snapshot");
const PROFILES_PATH = path.join(SNAPSHOT_DIR, "player-profiles.json");
const SEARCH_INDEX_PATH = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "data",
  "search-index.json",
);
const POOL_CACHE_PATH = path.join(REPO_ROOT, "scripts", ".cache", "commons_portrait_pool.json");
const GP_CACHE_PATH = path.join(REPO_ROOT, "scripts", ".cache", "gp-pel-official.json");
const ROSTER_API_CACHE_PATH = path.join(REPO_ROOT, "scripts", ".cache", "gp-pel-roster-api.json");
// Kept under the gitignored cache: Biome formats Markdown tables, and this is a run artifact.
const REPORT_PATH = path.join(REPO_ROOT, "scripts", ".cache", "hd-avatar-report.md");

interface SnapshotFranchise {
  id?: string | null;
  canonicalCode?: string | null;
  canonicalNameZh?: string | null;
}

interface SnapshotTransfer {
  fromFranchiseId?: string | null;
  toFranchiseId?: string | null;
}

interface SnapshotPlayerProfile {
  player: {
    id: string;
    liquipediaSlug: string;
    currentHandle: string;
    realNameZh: string | null;
    realNamePinyin: string | null;
    primaryRole: string;
    status: string;
    currentFranchiseId: string | null;
    currentFranchise?: SnapshotFranchise | null;
    avatarUrl: string | null;
  };
  aliases: Array<{ alias?: string }>;
  transfers: SnapshotTransfer[];
}

interface PortraitTarget {
  id: string;
  slug: string;
  handle: string;
  realNameZh: string | null;
  aliases: string[];
  franchiseIds: ReadonlySet<string>;
  isHomonym: boolean;
  candidate: CandidatePlayer;
}

interface ResolvedAsset {
  downloadUrl: string;
  widthPx: number | null;
  heightPx: number | null;
  originTitle: string;
  tier: AvatarSourceTier;
  /** The avatar already on disk, carried as a peer candidate so it can win and block a downgrade. */
  isExisting?: boolean;
}

interface StoredAsset {
  publicPath: string;
  fileSizeBytes: number;
  actualWidthPx: number;
  actualHeightPx: number;
  originTitle: string;
  originUrl: string;
  tier: AvatarSourceTier;
}

interface Row {
  handle: string;
  realName: string;
  source: string;
  outcome: string;
}

const counters = { wiki: 0, baike: 0, stored: 0, failed: 0, rejected: 0 };
const startedAt = Date.now();

function logRuntime(stage: string): void {
  console.log(`[avatars:hd] ⏱ ${stage} 用时 ${Math.round((Date.now() - startedAt) / 1000)}s`);
}

function parseArgs(argv: readonly string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const raw of argv) {
    if (!raw.startsWith("--")) continue;
    const body = raw.slice(2);
    const eq = body.indexOf("=");
    if (eq === -1) out[body] = true;
    else out[body.slice(0, eq)] = body.slice(eq + 1);
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function refererFor(url: string): string {
  if (/gtimg\.cn|hpjyesport|qq\.com/i.test(url)) return "https://gp.qq.com/";
  if (/bkimg|baidu/i.test(url)) return "https://baike.baidu.com/";
  return "https://liquipedia.net/";
}

/** Serializes MediaWiki calls behind a fixed interval so the shared API budget is never exceeded. */
class ThrottledFetcher {
  private lastAt = 0;

  constructor(private readonly intervalMs: number) {}

  async getJson(url: string): Promise<Record<string, unknown>> {
    const wait = this.lastAt + this.intervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastAt = Date.now();
    counters.wiki += 1;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`wiki HTTP ${res.status}`);
    return asRecord(await res.json());
  }

  async getBuffer(url: string): Promise<Buffer> {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, Referer: refererFor(url) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`image HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}

function apiUrl(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("format", "json");
  return url.toString();
}

function continuation(value: unknown, key: string): string | undefined {
  return str(asRecord(value)[key]);
}

/**
 * MediaWiki normalizes titles differently per endpoint: `allimages` yields `AG_久我.jpg` while
 * `imageinfo` echoes the canonical `AG 久我.jpg`, so both sides must be keyed identically.
 */
function titleKey(filename: string): string {
  return filename
    .replace(/^File:/i, "")
    .replace(/_/g, " ")
    .trim()
    .toLowerCase();
}

async function loadTargets(): Promise<PortraitTarget[]> {
  const profiles = Object.values(
    asRecord(JSON.parse(await readFile(PROFILES_PATH, "utf-8"))),
  ) as SnapshotPlayerProfile[];

  const base = profiles
    .filter((p) => p?.player?.id && p.player.liquipediaSlug)
    .map((p) => {
      const franchiseIds = new Set<string>();
      const primaryId = p.player.currentFranchiseId ?? p.player.currentFranchise?.id ?? null;
      if (primaryId) franchiseIds.add(primaryId);
      for (const t of p.transfers ?? []) {
        if (t.fromFranchiseId) franchiseIds.add(t.fromFranchiseId);
        if (t.toFranchiseId) franchiseIds.add(t.toFranchiseId);
      }
      const aliases = asArray<{ alias?: string }>(p.aliases)
        .map((a) => str(a.alias)?.trim() ?? "")
        .filter((a) => a.length >= 2);
      const candidate: CandidatePlayer = {
        id: p.player.id,
        liquipediaSlug: p.player.liquipediaSlug,
        currentHandle: p.player.currentHandle,
        realNameZh: p.player.realNameZh ?? null,
        realNamePinyin: p.player.realNamePinyin ?? null,
        primaryRole: p.player.primaryRole ?? "player",
        status: p.player.status ?? "active",
        currentFranchiseId: primaryId,
        currentClubCode: p.player.currentFranchise?.canonicalCode ?? null,
        currentClubName: p.player.currentFranchise?.canonicalNameZh ?? null,
        aliases,
        teammateCount: 0,
        transferCount: (p.transfers ?? []).length,
        priorityScore: 0,
      };
      return {
        id: p.player.id,
        slug: p.player.liquipediaSlug,
        handle: p.player.currentHandle,
        realNameZh: p.player.realNameZh ?? null,
        aliases,
        franchiseIds,
        candidate,
      };
    });

  const identityFrequency = new Map<string, number>();
  for (const t of base) {
    for (const key of [normalizePortraitToken(t.handle), normalizePortraitToken(t.slug)]) {
      if (key.length < 2) continue;
      identityFrequency.set(key, (identityFrequency.get(key) ?? 0) + 1);
    }
  }

  return base.map((t) => ({
    ...t,
    isHomonym:
      (identityFrequency.get(normalizePortraitToken(t.handle)) ?? 0) > 1 ||
      (identityFrequency.get(normalizePortraitToken(t.slug)) ?? 0) > 1,
  }));
}

/** Paged `allimages` prefix listing plus per-club category listing; cached on disk between runs. */
async function loadCommonsPool(fetcher: ThrottledFetcher): Promise<string[]> {
  try {
    const cached: unknown = JSON.parse(await readFile(POOL_CACHE_PATH, "utf-8"));
    if (Array.isArray(cached) && cached.length > 0) {
      console.log(`[avatars:hd] 复用 commons 肖像池缓存 ${cached.length} 个文件`);
      return cached as string[];
    }
  } catch {
    /* no cache yet */
  }

  const pool = new Set<string>();
  const steps = COMMONS_ALLIMAGES_PREFIXES.length + COMMONS_PORTRAIT_CATEGORIES.length;
  let done = 0;

  for (const prefix of COMMONS_ALLIMAGES_PREFIXES) {
    let cursor: string | undefined;
    do {
      const params: Record<string, string> = {
        action: "query",
        list: "allimages",
        aiprefix: prefix,
        aimlimit: String(LIST_LIMIT),
      };
      if (cursor) params.aicontinue = cursor;
      const json = await fetcher.getJson(apiUrl(COMMONS_API, params));
      for (const entry of asArray<Record<string, unknown>>(asRecord(json.query).allimages)) {
        const name = str(entry.name);
        if (name) pool.add(name);
      }
      cursor = continuation(json.continue, "aicontinue");
    } while (cursor);
    process.stdout.write(`\r[avatars:hd] 1/5 commons 肖像池 ${++done}/${steps}        `);
  }

  for (const category of COMMONS_PORTRAIT_CATEGORIES) {
    let cursor: string | undefined;
    do {
      const params: Record<string, string> = {
        action: "query",
        list: "categorymembers",
        cmtype: "file",
        cmlimit: String(LIST_LIMIT),
        cmtitle: category,
      };
      if (cursor) params.cmcontinue = cursor;
      const json = await fetcher.getJson(apiUrl(COMMONS_API, params));
      for (const entry of asArray<Record<string, unknown>>(asRecord(json.query).categorymembers)) {
        const title = str(entry.title);
        if (title) pool.add(title.replace(/^File:/i, ""));
      }
      cursor = continuation(json.continue, "cmcontinue");
    } while (cursor);
    process.stdout.write(`\r[avatars:hd] 1/5 commons 肖像池 ${++done}/${steps}        `);
  }
  console.log("");

  const files = [...pool];
  await mkdir(path.dirname(POOL_CACHE_PATH), { recursive: true });
  await writeFile(POOL_CACHE_PATH, `${JSON.stringify(files, null, 2)}\n`, "utf-8");
  return files;
}

/**
 * Builds `uid -> official entry`. Two domestic sources feed it: the plain-HTTP sweep over every PEL
 * season (widest coverage, includes players already off the current roster) and the headless capture
 * of the live match-center payloads. The uid is the only stable join key across the current-season CDN
 * and the legacy 400x400 CDN.
 */
async function loadOfficialRoster(
  allowHarvest: boolean,
): Promise<Map<string, { names: Set<string>; clubHint: string | null }>> {
  const uidToEntry = new Map<string, { names: Set<string>; clubHint: string | null }>();
  const add = (uid: string | null, names: readonly string[], clubHint: string | null): void => {
    if (!uid) return;
    const entry = uidToEntry.get(uid) ?? { names: new Set<string>(), clubHint: null };
    for (const name of names) {
      if (name) entry.names.add(name);
    }
    entry.clubHint ??= clubHint;
    uidToEntry.set(uid, entry);
  };

  let sweep = await loadOfficialRosterSweep(ROSTER_API_CACHE_PATH);
  if (sweep) {
    console.log(
      `[avatars:hd] 复用官方赛季接口缓存（${sweep.entries.length} uid · ${sweep.seasonIds.length} 赛季）`,
    );
  } else if (allowHarvest) {
    try {
      sweep = await sweepOfficialRosters({
        onProgress: (label) =>
          process.stdout.write(`\r[avatars:hd] 官方赛季接口 ${label}          `),
      });
      console.log("");
      await mkdir(path.dirname(ROSTER_API_CACHE_PATH), { recursive: true });
      await writeFile(ROSTER_API_CACHE_PATH, JSON.stringify(sweep), "utf-8");
    } catch (err) {
      console.warn(
        `[avatars:hd] 官方赛季接口扫描失败（${err instanceof Error ? err.message : err}）`,
      );
    }
  }
  for (const entry of sweep?.entries ?? []) {
    add(
      entry.uid,
      entry.names,
      entry.clubHints.find((c) => !entry.names.includes(c)) ?? entry.clubHints[0] ?? null,
    );
  }
  const swept = uidToEntry.size;

  let snapshot: GpHarvestSnapshot | null = null;
  try {
    snapshot = JSON.parse(await readFile(GP_CACHE_PATH, "utf-8")) as GpHarvestSnapshot;
  } catch {
    snapshot = null;
  }

  if (!snapshot && allowHarvest) {
    try {
      snapshot = await harvestGpOfficialJson({ savePath: GP_CACHE_PATH });
      console.log(`[avatars:hd] 官方 JSON 捕获完成：${snapshot.sources.length} 份响应`);
    } catch (err) {
      console.warn(
        `[avatars:hd] 官方 JSON 捕获失败（${err instanceof Error ? err.message : err}），仅用赛季接口`,
      );
    }
  }

  for (const source of snapshot?.sources ?? []) {
    for (const portrait of extractTencentPlayerPortraits(source.payload)) {
      add(
        portrait.imageUrl.match(/(\d{6,10})\.\w{3,4}$/)?.[1] ?? null,
        portrait.names,
        portrait.clubHint,
      );
    }
  }
  console.log(`[avatars:hd] 官方 uid 映射 ${uidToEntry.size} 人（其中赛季接口 ${swept} 人）`);
  return uidToEntry;
}

/**
 * Page images only count when the filename actually names the player, so event banners and club marks
 * embedded on the same page cannot be mistaken for a portrait.
 */
function rankPageImages(fileTitles: readonly string[], target: PortraitTarget): string[] {
  const identities = [target.handle, target.realNameZh ?? "", ...target.aliases]
    .map(normalizePortraitToken)
    .filter((t) => t.length >= 2);
  if (identities.length === 0) return [];

  const matched: Array<{ filename: string; recency: number }> = [];
  for (const title of fileTitles) {
    const bare = title.replace(/^File:/i, "").trim();
    if (!bare || isPlaceholderAvatarFilename(bare)) continue;
    const parsed = parseCommonsPortraitFilename(bare);
    if (!parsed) continue;
    const namesPlayer = parsed.identityTokens.some((tok) =>
      identities.some((id) => id === tok || (id.length >= 3 && tok.includes(id))),
    );
    if (!namesPlayer) continue;
    matched.push({ filename: bare, recency: parsed.year ?? 0 });
  }
  return matched
    .sort((a, b) => b.recency - a.recency)
    .slice(0, MAX_CANDIDATES_PER_SOURCE)
    .map((m) => m.filename);
}

async function fetchPageImages(
  fetcher: ThrottledFetcher,
  targets: readonly PortraitTarget[],
): Promise<Map<string, string[]>> {
  const idBySlug = new Map(targets.map((t) => [t.slug, t.id]));
  const out = new Map<string, string[]>();
  const slugs = [...idBySlug.keys()];

  for (let i = 0; i < slugs.length; i += WIKI_BATCH) {
    const chunk = slugs.slice(i, i + WIKI_BATCH);
    const json = await fetcher.getJson(
      apiUrl(WIKI_API, {
        action: "query",
        prop: "images",
        imlimit: "60",
        redirects: "1",
        titles: chunk.join("|"),
      }),
    );
    const query = asRecord(json.query);
    const redirectFrom = str(asArray<Record<string, unknown>>(query.normalized)[0]?.from);
    for (const [key, pageRaw] of Object.entries(asRecord(query.pages))) {
      const page = asRecord(pageRaw);
      const files = asArray<{ title?: string }>(page.images)
        .map((f) => str(f.title) ?? "")
        .filter(Boolean);
      const title = str(page.title) ?? "";
      const playerId =
        idBySlug.get(title) ??
        idBySlug.get(key) ??
        (redirectFrom ? idBySlug.get(redirectFrom) : undefined);
      if (playerId) out.set(playerId, files);
    }
    process.stdout.write(
      `\r[avatars:hd] 2/5 Liquipedia 词条图片 ${Math.min(i + WIKI_BATCH, slugs.length)}/${slugs.length}`,
    );
  }
  console.log("");
  return out;
}

async function fetchImageInfo(
  fetcher: ThrottledFetcher,
  filenames: readonly string[],
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < filenames.length; i += WIKI_BATCH) {
    const chunk = filenames.slice(i, i + WIKI_BATCH);
    const json = await fetcher.getJson(
      apiUrl(COMMONS_API, {
        action: "query",
        prop: "imageinfo",
        iiprop: "url|mime|size",
        iiurlwidth: String(MAX_ORIGINAL_WIDTH_PX),
        redirects: "1",
        titles: chunk.map((f) => `File:${f}`).join("|"),
      }),
    );
    for (const pageRaw of Object.values(asRecord(asRecord(json.query).pages))) {
      const page = asRecord(pageRaw);
      const info = asArray<Record<string, unknown>>(page.imageinfo)[0];
      const title = str(page.title);
      if (info && title) out.set(titleKey(title), info);
    }
    process.stdout.write(
      `\r[avatars:hd] 3/5 原图尺寸解析 ${Math.min(i + WIKI_BATCH, filenames.length)}/${filenames.length}`,
    );
  }
  console.log("");
  return out;
}

function wikiAsset(
  filename: string,
  infoByTitle: ReadonlyMap<string, Record<string, unknown>>,
): ResolvedAsset | null {
  const info = infoByTitle.get(titleKey(filename));
  if (!info) return null;
  const selected = selectPortraitAsset(
    {
      url: str(info.url),
      thumburl: str(info.thumburl),
      width: num(info.width),
      height: num(info.height),
      thumbwidth: num(info.thumbwidth),
      thumbheight: num(info.thumbheight),
    },
    MAX_ORIGINAL_WIDTH_PX,
  );
  if (!selected) return null;
  return {
    downloadUrl: selected.downloadUrl,
    widthPx: selected.widthPx,
    heightPx: selected.heightPx,
    originTitle: filename,
    tier: /\/commons\//.test(selected.downloadUrl) ? "liquipedia_commons" : "liquipedia_infobox",
  };
}

async function queryBaikeCard(key: string): Promise<BaikeLemmaCardResponse | null> {
  const url = new URL(BAIKE_API);
  url.searchParams.set("scope", "103");
  url.searchParams.set("format", "json");
  url.searchParams.set("appid", BAIKE_APPID);
  url.searchParams.set("bk_length", "600");
  url.searchParams.set("bk_key", key);
  counters.baike += 1;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, Referer: "https://baike.baidu.com/" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const json = asRecord(await res.json()) as BaikeLemmaCardResponse;
    return json.image ? json : null;
  } catch {
    return null;
  }
}

async function resolveBaikeAsset(target: PortraitTarget): Promise<ResolvedAsset | null> {
  const keys: string[] = [];
  if (target.realNameZh) keys.push(target.realNameZh);
  if (target.handle.length >= 2 || /[\u4e00-\u9fff]/.test(target.handle)) keys.push(target.handle);
  for (const a of target.aliases) if (!keys.includes(a)) keys.push(a);

  for (const key of keys.slice(0, 3)) {
    const card = await queryBaikeCard(key);
    if (
      !card?.image ||
      !isVerifiedPelBaikeCard(
        card,
        { currentHandle: target.handle, realNameZh: target.realNameZh },
        target.aliases,
      )
    ) {
      continue;
    }
    const w = card.imageWidth ?? 0;
    const h = card.imageHeight ?? 0;
    if ((w > 0 && w < MIN_HD_WIDTH_PX) || (h > 0 && h < MIN_HD_WIDTH_PX)) continue;
    const { preferredUrl } = buildBosPortraitDownloadUrls(card.image);
    if (!preferredUrl) continue;
    return {
      downloadUrl: preferredUrl,
      widthPx: w > 0 ? w : null,
      heightPx: h > 0 ? h : null,
      originTitle: `百度百科 ${card.title ?? target.handle}`,
      tier: "cn_baike",
    };
  }
  return null;
}

/** Declared widths are hints; the raster header decides. Returns null when unusable. */
async function fetchVerified(
  fetcher: ThrottledFetcher,
  asset: ResolvedAsset,
): Promise<{ buffer: Buffer; stored: StoredAsset } | null> {
  let buffer: Buffer;
  try {
    buffer = await fetcher.getBuffer(asset.downloadUrl);
  } catch (err) {
    counters.failed += 1;
    console.warn(
      `\n[avatars:hd] 下载失败 ${asset.originTitle}: ${err instanceof Error ? err.message : err}`,
    );
    return null;
  }
  const ext = detectRasterExtFromBuffer(buffer);
  const dims = readRasterDimensions(buffer);
  if (!ext || !dims) {
    counters.rejected += 1;
    return null;
  }
  if (dims.width < MIN_HD_WIDTH_PX || buffer.length > MAX_BYTES_PER_AVATAR) {
    counters.rejected += 1;
    return null;
  }
  return {
    buffer,
    stored: {
      publicPath: `(dry-run)${ext}`,
      fileSizeBytes: buffer.length,
      actualWidthPx: dims.width,
      actualHeightPx: dims.height,
      originTitle: asset.originTitle,
      originUrl: asset.downloadUrl,
      tier: asset.tier,
    },
  };
}

async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index] as T, index);
    }
  });
  await Promise.all(runners);
}

/** True when a candidate is a domestic portrait sharp enough to outrank any Liquipedia asset. */
function isDomesticHd(asset: ResolvedAsset): boolean {
  return isDomesticOrManualSource(asset.tier) && (asset.widthPx ?? 0) >= DOMESTIC_HD_FLOOR_PX;
}

/** True when this player already has a domestic portrait sharp enough to be the final answer. */
function hasDomesticCover(list: readonly ResolvedAsset[]): boolean {
  return list.some(isDomesticHd);
}

/** A 百科 portrait can never outrank an official one, so an official hit ends the search for that player. */
function hasOfficialCover(list: readonly ResolvedAsset[]): boolean {
  return list.some((a) => a.tier === "cn_official" && (a.widthPx ?? 0) >= DOMESTIC_HD_FLOOR_PX);
}

/** Provenance group: official headshot first, other domestic HD second, everything else last. */
function provenanceScore(asset: ResolvedAsset): number {
  if ((asset.widthPx ?? 0) < DOMESTIC_HD_FLOOR_PX) return 0;
  if (asset.tier === "cn_official") return 2;
  return isDomesticOrManualSource(asset.tier) ? 1 : 0;
}

/**
 * Tencent official ranks highest: a genuine 400x400 official headshot wins over any 百科 or Liquipedia
 * asset however many pixels larger. Other domestic HD comes next, and only within the same group does
 * width decide. A sub-HD candidate scores 0, so it can never make an avatar blurrier to chase tier.
 */
function compareCandidates(a: ResolvedAsset, b: ResolvedAsset): number {
  const groupGap = provenanceScore(b) - provenanceScore(a);
  if (groupGap !== 0) return groupGap;
  const widthGap = (b.widthPx ?? 0) - (a.widthPx ?? 0);
  if (widthGap !== 0) return widthGap;
  return AVATAR_SOURCE_RANK[b.tier] - AVATAR_SOURCE_RANK[a.tier];
}

function reportFatal(err: unknown): void {
  console.error("[avatars:hd] checkpoint failed:", err);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dryRun = args["dry-run"] === true;
  const phase = typeof args.phase === "string" ? args.phase : "all";
  const skipHdDone = args["skip-hd-done"] === true;
  const noHarvest = args["no-harvest"] === true;
  const limit = typeof args.limit === "string" ? Number(args.limit) : Number.POSITIVE_INFINITY;
  // The 百科 stage is rate-limited to roughly one player per second, so long runs are resumable in
  // slices instead of one request that can be interrupted.
  const offset = typeof args.offset === "string" ? Math.max(0, Number(args.offset)) : 0;

  const targets = await loadTargets();
  const registry = await loadAvatarSources();
  console.log(
    `[avatars:hd] snapshot 选手 ${targets.length} 人 · 注册表 ${Object.keys(registry).length} 人` +
      `${dryRun ? " · dry-run" : ""}`,
  );

  const scoped = targets
    .filter((t) => {
      const existing = registry[t.id];
      // Manual portraits are curated inputs; this pipeline must never overwrite them.
      if (existing && String(existing.source).startsWith("manual")) return false;
      if (!skipHdDone) return true;
      return (existing?.width ?? 0) < 800;
    })
    .slice(offset, Number.isFinite(limit) ? offset + limit : targets.length);
  console.log(`[avatars:hd] 本轮处理 ${scoped.length} 人`);

  const idByTarget = new Map(scoped.map((t) => [t.id, t]));
  const candidates = new Map<string, ResolvedAsset[]>();
  const push = (id: string, asset: ResolvedAsset | null): void => {
    if (!asset) return;
    const list = candidates.get(id) ?? [];
    if (!list.some((c) => c.downloadUrl === asset.downloadUrl)) {
      list.push(asset);
      candidates.set(id, list);
    }
  };

  for (const t of scoped) {
    const existing = registry[t.id];
    if (existing?.localPublicPath) {
      push(t.id, {
        downloadUrl: "",
        widthPx: existing.width ?? null,
        heightPx: existing.height ?? null,
        originTitle: `现有 ${existing.source}`,
        tier: existing.source,
        isExisting: true,
      });
    }
  }

  if (phase === "official" || phase === "all") {
    const roster = await loadOfficialRoster(!noHarvest);
    const lookup = buildPlayerLookupIndex(scoped.map((t) => t.candidate));
    let linked = 0;
    for (const [uid, entry] of roster) {
      let target: PortraitTarget | null = null;
      for (const name of entry.names) {
        const matched = matchKeyToUniquePlayer(name, lookup, entry.clubHint).player;
        if (matched) {
          target = idByTarget.get(matched.id) ?? null;
          break;
        }
      }
      if (!target) continue;
      linked += 1;
      push(target.id, {
        downloadUrl: `${TENCENT_LEGACY_PLAYER_BASE}${uid}.png`,
        widthPx: TENCENT_LEGACY_WIDTH_PX,
        heightPx: TENCENT_LEGACY_WIDTH_PX,
        originTitle: `腾讯官方 uid ${uid}`,
        tier: "cn_official",
      });
    }
    console.log(`[avatars:hd] 官方 uid 命中选手 ${linked} 人（400×400 legacy 定妆照）`);
    logRuntime("腾讯官方");
  }

  if (phase === "liquipedia" || phase === "all") {
    // Overseas fallback only: anyone already holding a domestic HD portrait is skipped, so the shared
    // Liquipedia API budget goes to players the domestic sources genuinely cannot cover.
    const wikiScope = scoped.filter((t) => !hasDomesticCover(candidates.get(t.id) ?? []));
    console.log(
      `[avatars:hd] 2/5 Liquipedia 兜底 ${wikiScope.length} 人（国内已覆盖 ` +
        `${scoped.length - wikiScope.length} 人，跳过其海外请求）`,
    );
    const fetcher = new ThrottledFetcher(WIKI_INTERVAL_MS);
    const index: CommonsPortraitIndex = buildCommonsPortraitIndex(await loadCommonsPool(fetcher));
    console.log(`[avatars:hd] 肖像池可用肖像文件 ${index.files.length} 个`);

    const pageImages = await fetchPageImages(fetcher, wikiScope);
    const wanted = new Map<string, string[]>();
    for (const t of wikiScope) {
      const filenames: string[] = [];
      const poolHit = matchCommonsPortraitForPlayer(
        {
          id: t.id,
          currentHandle: t.handle,
          liquipediaSlug: t.slug,
          aliases: t.aliases,
          franchiseIds: t.franchiseIds,
          isHomonym: t.isHomonym,
        },
        index,
      );
      if (poolHit) filenames.push(poolHit.filename);
      for (const f of rankPageImages(pageImages.get(t.id) ?? [], t)) {
        if (!filenames.includes(f)) filenames.push(f);
      }
      if (filenames.length > 0) {
        wanted.set(t.id, filenames.slice(0, MAX_CANDIDATES_PER_SOURCE));
      }
    }
    const titles = [...new Set([...wanted.values()].flat())];
    console.log(`[avatars:hd] Liquipedia 候选肖像文件 ${titles.length} 个，覆盖 ${wanted.size} 人`);

    logRuntime("Liquipedia 词条图片");
    const infoByTitle = await fetchImageInfo(fetcher, titles);
    for (const [id, filenames] of wanted) {
      for (const f of filenames) push(id, wikiAsset(f, infoByTitle));
    }
  }

  if (phase === "baike" || phase === "all") {
    // 百科 only fills the gap: an official headshot already wins the ranking, so querying 百科 for that
    // player would burn the rate limit on a candidate that cannot be used.
    const needBaike = scoped.filter((t) => !hasOfficialCover(candidates.get(t.id) ?? []));
    console.log(`[avatars:hd] 4/5 百度百科补齐 ${needBaike.length} 人 ...`);
    let hits = 0;
    for (let i = 0; i < needBaike.length; i += 1) {
      const target = needBaike[i] as PortraitTarget;
      const asset = await resolveBaikeAsset(target);
      if (asset) {
        push(target.id, asset);
        hits += 1;
      }
      await sleep(BAIKE_INTERVAL_MS);
      process.stdout.write(`\r[avatars:hd] 4/5 百科 ${i + 1}/${needBaike.length} 命中 ${hits}   `);
    }
    console.log("");
    logRuntime("原图尺寸解析");
  }

  const rows: Row[] = [];
  logRuntime("候选收集完成");
  let skippedAsBest = 0;
  const jobs = scoped
    .map((t) => ({ target: t, list: [...(candidates.get(t.id) ?? [])].sort(compareCandidates) }))
    .filter((j) => j.list.some((c) => !c.isExisting));
  console.log(`[avatars:hd] 5/5 待校验下载 ${jobs.length} 人`);

  // A multi-thousand-request pass is easily interrupted, so progress is checkpointed rather than
  // written only on success. `chain` serializes the checkpoint writes against each other.
  let chain: Promise<void> = Promise.resolve();
  const flush = (force = false): void => {
    if (dryRun) return;
    if (!force && (rows.length === 0 || rows.length % FLUSH_EVERY !== 0)) return;
    chain = chain.then(async () => {
      await syncSnapshotAvatarUrls(registry);
      await saveAvatarSources(registry);
      await writeReport(rows, dryRun);
    }, reportFatal);
  };

  const verifyFetcher = new ThrottledFetcher(0);
  let done = 0;
  await runPool(jobs, DOWNLOAD_CONCURRENCY, async ({ target, list }) => {
    for (const asset of list) {
      if (asset.isExisting) {
        skippedAsBest += 1;
        break;
      }
      const verified = await fetchVerified(verifyFetcher, asset);
      if (!verified) continue;
      let publicPath = verified.stored.publicPath;
      if (!dryRun) {
        const written = await writePlayerAvatarFile(
          target.id,
          detectRasterExtFromBuffer(verified.buffer) ?? ".jpg",
          verified.buffer,
          AVATARS_DIR,
        );
        publicPath = written.publicPath;
        counters.stored += 1;
        registry[target.id] = {
          playerId: target.id,
          handle: target.handle,
          source: verified.stored.tier,
          localPublicPath: publicPath,
          originTitle: verified.stored.originTitle,
          originUrl: verified.stored.originUrl,
          width: verified.stored.actualWidthPx,
          height: verified.stored.actualHeightPx,
          fileSizeBytes: verified.stored.fileSizeBytes,
          updatedAt: new Date().toISOString(),
        };
      }
      rows.push({
        handle: target.handle,
        realName: target.realNameZh ?? "-",
        source: verified.stored.tier,
        outcome: `${verified.stored.actualWidthPx}×${verified.stored.actualHeightPx} ${(
          verified.stored.fileSizeBytes / 1024
        ).toFixed(0)}KB · ${verified.stored.originTitle}`,
      });
      break;
    }
    flush();
    done += 1;
    process.stdout.write(`\r[avatars:hd] 5/5 下载校验 ${done}/${jobs.length}      `);
  });
  console.log("");
  await chain;

  if (!dryRun) {
    flush(true);
    await chain;
    console.log(`[avatars:hd] 注册表与快照已同步 ${Object.keys(registry).length} 条`);
  }

  console.log(
    `[avatars:hd] 完成：${dryRun ? "命中" : "落盘"} ${rows.length} 张 · 现有图已是最优 ${skippedAsBest} 人 · ` +
      `下载失败 ${counters.failed} · 拒收 ${counters.rejected}；wiki ${counters.wiki} 次 · 百科 ${counters.baike} 次`,
  );
}

/**
 * Points every nested `avatarUrl` at the file currently on disk. Teammate cards inside
 * `teammatesBySeason` carry the same field, and a re-encoded portrait changes extension, so this walks
 * the whole tree instead of only the top-level player entry.
 */
function rewriteAvatarRefs(node: unknown, byId: ReadonlyMap<string, string>): number {
  if (Array.isArray(node)) {
    return node.reduce((total, item) => total + rewriteAvatarRefs(item, byId), 0);
  }
  if (!node || typeof node !== "object") return 0;
  const record = node as Record<string, unknown>;
  let changed = 0;
  const id = typeof record.id === "string" ? record.id : null;
  if (id && "avatarUrl" in record) {
    const next = byId.get(id) ?? null;
    if (record.avatarUrl !== next) {
      record.avatarUrl = next;
      changed += 1;
    }
  }
  for (const value of Object.values(record)) changed += rewriteAvatarRefs(value, byId);
  return changed;
}

/** Rewrites snapshot `avatarUrl` fields from the files actually present on disk. */
async function syncSnapshotAvatarUrls(registry: AvatarSourceRegistry): Promise<number> {
  const byId = new Map<string, string>();
  for (const file of await readdir(AVATARS_DIR)) {
    const id = file.slice(0, -path.extname(file).length);
    if (!byId.has(id)) byId.set(id, `/avatars/players/${file}`);
  }

  const profiles = asRecord(JSON.parse(await readFile(PROFILES_PATH, "utf-8")));
  let synced = 0;
  for (const key of Object.keys(profiles)) {
    const entry = asRecord(profiles[key]);
    const player = asRecord(entry.player);
    const next = byId.get(key) ?? null;
    if (player.avatarUrl !== next) {
      player.avatarUrl = next;
      entry.player = player;
      profiles[key] = entry;
      synced += 1;
    }
    synced += rewriteAvatarRefs(entry, byId);
  }
  await writeFile(PROFILES_PATH, JSON.stringify(profiles), "utf-8");

  const index = asRecord(JSON.parse(await readFile(SEARCH_INDEX_PATH, "utf-8")));
  synced += rewriteAvatarRefs(index, byId);
  await writeFile(SEARCH_INDEX_PATH, JSON.stringify(index), "utf-8");

  for (const id of Object.keys(registry)) {
    const rec = registry[id];
    const onDisk = byId.get(id);
    if (rec && onDisk) rec.localPublicPath = onDisk;
  }
  return synced;
}

async function writeReport(rows: readonly Row[], dryRun: boolean): Promise<void> {
  if (rows.length === 0) return;
  const bySource = new Map<string, number>();
  for (const r of rows) bySource.set(r.source, (bySource.get(r.source) ?? 0) + 1);
  const lines = [
    "# 高清头像重抓报告（HD Avatar Refetch）",
    "",
    `- **时间**：${new Date().toISOString()}${dryRun ? "（dry-run，未落盘）" : ""}`,
    `- **请求**：Liquipedia API ${counters.wiki} 次 · 百度百科 ${counters.baike} 次`,
    `- **结果**：${dryRun ? "命中" : "落盘"} ${rows.length}（${[...bySource.entries()]
      .map(([k, v]) => `${k} ${v}`)
      .join(" · ")}）· 下载失败 ${counters.failed} · 拒收 ${counters.rejected}`,
    "",
    "| 选手 | 实名 | 来源 | 结果 |",
    "| :--- | :--- | :--- | :--- |",
    ...rows.map((r) => `| ${r.handle} | ${r.realName} | \`${r.source}\` | ${r.outcome} |`),
    "",
  ];
  await writeFile(REPORT_PATH, lines.join("\n"), "utf-8");
  console.log("[avatars:hd] 报告 -> scripts/.cache/hd-avatar-report.md");
}

const isMainModule =
  !!process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  main().catch((err: unknown) => {
    console.error("[avatars:hd] Fatal error:", err);
    process.exitCode = 1;
  });
}
