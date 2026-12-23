import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeDb,
  db,
  franchises,
  getTeammateGraphData,
  playerAliases,
  players,
  transfers,
} from "@pel/db";
import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import {
  AVATAR_RASTER_EXTS,
  AVATARS_PUBLIC_DIR,
  type AvatarRasterExt,
  type AvatarSourceRegistry,
  type AvatarSourceTier,
  deriveImageExt,
  detectRasterExtFromBuffer,
  findExistingLocalAvatar,
  isDomesticOrManualSource,
  LOW_RES_AVATAR_WIDTH_PX,
  loadAvatarSources,
  readLocalAvatarWidthPx,
  saveAvatarSources,
  shouldReplaceAvatarSource,
  writePlayerAvatarFile,
} from "./avatar-sources.js";
import {
  type GpHarvestSnapshot,
  harvestGpOfficialJson,
  parseJsonOrJsonp,
} from "./fetch-gp-official-json.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const CACHE_DIR = path.join(REPO_ROOT, "scripts", ".cache");
const GP_OFFICIAL_CACHE_PATH = path.join(CACHE_DIR, "gp-pel-official.json");
const INBOX_DIR = path.join(REPO_ROOT, "scripts", "avatars-inbox");
const MANUAL_AVATARS_PATH = path.join(REPO_ROOT, "scripts", "etl", "manual-avatars.json");
const CN_MANIFEST_PATH = path.join(REPO_ROOT, "scripts", "cn-avatar-manifest.md");
const MISSING_ACTIVE_JSON_PATH = path.join(
  REPO_ROOT,
  "scripts",
  "etl",
  "missing-active-avatars.json",
);

const BAIKE_OPENAPI_BASE =
  "https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_length=600&bk_key=";

/** Legacy PEL match-center CDN carrying the genuine 400x400 studio headshot per uid. */
const TENCENT_LEGACY_PORTRAIT_PREFIX =
  "https://game.gtimg.cn/images/gp/act/a20210207match_data/player/";
const REQUEST_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MIN_API_INTERVAL_MS = 320;
const MIN_IMG_INTERVAL_MS = 250;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_CONSECUTIVE_CDN_FAILURES = 6;

loadEnv({ path: path.join(REPO_ROOT, ".env") });

export interface BaikeCardItem {
  key?: string;
  name?: string;
  value?: string[];
}

export interface BaikeLemmaCardResponse {
  id?: number;
  subLemmaId?: number;
  newLemmaId?: number;
  key?: string;
  title?: string;
  desc?: string;
  abstract?: string;
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
  url?: string;
  card?: BaikeCardItem[];
}

export interface ManualAvatarEntry {
  /** Player DB id, currentHandle, or realNameZh */
  player: string;
  /** Direct https:// image URL or repo-relative local file path */
  url: string;
  /** Optional note (e.g. "2026 PEL春季赛官博定妆照") */
  note?: string;
}

export interface ManualAvatarsFile {
  $comment?: string;
  entries?: ManualAvatarEntry[];
}

export interface CandidatePlayer {
  id: string;
  liquipediaSlug: string;
  currentHandle: string;
  realNameZh: string | null;
  realNamePinyin: string | null;
  primaryRole: string;
  status: string;
  currentFranchiseId: string | null;
  currentClubCode: string | null;
  currentClubName: string | null;
  aliases: string[];
  teammateCount: number;
  transferCount: number;
  priorityScore: number;
}

export interface ExtractedTencentPortrait {
  names: string[];
  clubHint: string | null;
  imageUrl: string;
  score: number;
}

interface CnRunEntry {
  player: CandidatePlayer;
  source: AvatarSourceTier | null;
  localPublicPath: string | null;
  originTitle: string | null;
  originUrl: string | null;
  width: number | null;
  height: number | null;
  fileSizeBytes: number;
  status: "domestic_hd" | "manual_hd" | "kept_existing" | "missing";
  note: string;
}

const STRICT_PEL_CONTEXT_REGEX =
  /和平精英|(?<![A-Za-z])PEL(?![A-Za-z])|PUBG\s*Mobile|刺激战场|NV-?XQF|天霸电子竞技|童家堡|成都AG.*和平|北京WBG.*和平|深圳4AM.*和平|深圳STE|长沙TEC|湖南TEC|广州TT.*和平|无锡KONE|杭州LGD.*和平|上海NV|武汉RSG|浙江RSG|江苏VS|山东ST|苏州KSG.*和平|北京JDG.*和平|广东ACT|ACT电竞|厦门PAI|成都TC/i;

const NON_PEL_DESC_REJECT_REGEX =
  /演员|歌手|导演|主持人|烈士|小说|漫画|动画|衍生作品|角色|节奏大师|英雄联盟|LPL|王者荣耀|KPL|DOTA|CS:?GO|CS2|无畏契约|VALORANT|守望先锋|第五人格|穿越火线|CFPL|QQ飞车|永劫无间|足球|篮球|乒乓球|羽毛球|学者|教授|画家|作家|企业家|政治|医生|律师/i;

const IMAGE_URL_FIELD_REGEX =
  /(s?head_?(?:img|url|pic)?|s?avatar_?(?:url|img)?|s?photo_?(?:url|img)?|s?portrait|s?face|s?player_?(?:pic|img|photo|head)|half_?body|pic_?url|img_?url|^icon$|^pic$|^img$|^image$)/i;
const HEADSHOT_PREFERRED_FIELD_REGEX =
  /(head|avatar|face|portrait|player_?(?:pic|img|head)|^icon$)/i;
const NON_PORTRAIT_KEY_OR_URL_REGEX =
  /(team_?logo|club_?logo|\/team\/|\/tga\/|banner|background|backdrop|sponsor|trophy|weapon|skin|share_?img|qrcode|poster_?bg|public\/logo|match-avatar|match2_kv)/i;
const NAME_FIELD_REGEX =
  /(s?player_?name|s?nick_?name|s?game_?name|s?real_?name|s?member_?name|s?user_?name|^s?name$|handle|game_?id)/i;
const CLUB_PREFIX_SPLIT_REGEX = /[・·•.．]+/;

/**
 * Splits Tencent PEL club-prefixed handles like `杭州LGD・阿福`, `北京WBG・SuKi`, `福州NV・77H`
 * into `{ handle: "阿福", clubHint: "杭州LGD" }` so they cleanly match DB players and disambiguate homonyms.
 */
export function splitTencentClubPrefixedName(rawName: string): {
  handle: string;
  clubHint: string | null;
} {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return { handle: "", clubHint: null };
  }
  const parts = trimmed
    .split(CLUB_PREFIX_SPLIT_REGEX)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length >= 2) {
    const clubHint = parts[0] ?? null;
    const handle = parts.slice(1).join(".");
    return { handle, clubHint };
  }
  return { handle: trimmed, clubHint: null };
}

export function stripHtmlTags(input: string): string {
  return input
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strictly validates that a Baidu Baike `BaikeLemmaCardApi` payload describes the target
 * PEL / Peacekeeper Elite player or coach — eliminating actors, novel characters, martyrs,
 * and cross-game esports players (KPL / LPL / Valorant / Rhythm Master).
 */
export function isVerifiedPelBaikeCard(
  data: BaikeLemmaCardResponse,
  player: { currentHandle: string; realNameZh: string | null },
  aliases: readonly string[],
): boolean {
  if (!data.title) {
    return false;
  }

  const desc = stripHtmlTags(data.desc ?? "");
  const abstract = stripHtmlTags(data.abstract ?? "");
  const cardText = (data.card ?? [])
    .map((c) => `${stripHtmlTags(c.name ?? "")}:${(c.value ?? []).map(stripHtmlTags).join(" ")}`)
    .join(" ");
  const fullBlob = `${data.title} ${desc} ${abstract} ${cardText}`;

  // Hard reject non-PEL professions/games in `desc` unless `desc` itself states 和平精英 / PEL
  if (
    NON_PEL_DESC_REJECT_REGEX.test(desc) &&
    !/和平精英|(?<![A-Za-z])PEL(?![A-Za-z])/i.test(desc)
  ) {
    return false;
  }

  // Must explicitly reference 和平精英 / PEL / PUBG Mobile / 刺激战场 / PEL-exclusive club
  if (!STRICT_PEL_CONTEXT_REGEX.test(fullBlob)) {
    return false;
  }

  // If DB has a Chinese real name and Baike card specifies 中文名/本名, require >= 2 overlapping chars
  if (player.realNameZh) {
    const zhNameCard = (data.card ?? []).find(
      (c) => stripHtmlTags(c.name ?? "") === "中文名" || stripHtmlTags(c.name ?? "") === "本名",
    );
    if (zhNameCard?.value && zhNameCard.value.length > 0) {
      const cardNames = zhNameCard.value.map(stripHtmlTags).join(" ");
      const targetName = player.realNameZh.trim();
      const overlap = [...targetName].filter((ch) => cardNames.includes(ch)).length;
      if (overlap < Math.min(2, targetName.length)) {
        return false;
      }
    }
  }

  // Cross-check identity mention (real name, handle, or non-trivial alias)
  const lowerBlob = fullBlob.toLowerCase();
  if (player.realNameZh && lowerBlob.includes(player.realNameZh.trim().toLowerCase())) {
    return true;
  }
  const cleanHandle = player.currentHandle.trim().toLowerCase();
  if (
    (cleanHandle.length >= 2 || /[\u4e00-\u9fff]/.test(cleanHandle)) &&
    lowerBlob.includes(cleanHandle)
  ) {
    return true;
  }
  for (const alias of aliases) {
    const cleanAlias = alias.trim().toLowerCase();
    if (cleanAlias.length >= 2 && lowerBlob.includes(cleanAlias)) {
      return true;
    }
  }
  return false;
}

/**
 * Builds reliable download URLs for Baidu Baike BOS images (`bkimg.cdn.bcebos.com/pic/...`).
 * Note: Baike's BOS bucket rejects custom unsigned `x-bce-process=image/resize...` transforms with HTTP 400.
 * Therefore we try the bare original object URL first (clean JPG/PNG) and fall back to the exact API URL.
 */
export function buildBosPortraitDownloadUrls(rawImageUrl: string): {
  preferredUrl: string;
  fallbackUrl: string;
} {
  const trimmed = rawImageUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.endsWith("bcebos.com")) {
      const bareOriginal = `${parsed.origin}${parsed.pathname}`;
      return {
        preferredUrl: bareOriginal,
        fallbackUrl: trimmed,
      };
    }
    return { preferredUrl: trimmed, fallbackUrl: trimmed };
  } catch {
    return { preferredUrl: trimmed, fallbackUrl: trimmed };
  }
}

/**
 * Both Tencent portrait CDNs key assets by the same numeric uid, but only the legacy match-center
 * path serves a real 400x400 studio headshot. The current-season `res.hpjyesport.qq.com/hpjy/static/
 * image/player/default/<season>/<uid>.png` asset is intrinsically 100x100, and asking its CDN for
 * `imageMogr2/thumbnail/800x` returns a stretched copy rather than extra detail, so it must never be
 * treated as the high-definition source.
 */
export function deriveTencentLegacyPortraitUrl(url: string): string | null {
  const uid = url.match(
    /\/player\/(?:default\/)?(?:\d{4}[A-Z]+[_A-Z0-9]*\/)?(\d{6,10})\.\w{3,4}(?:\?|$)/i,
  )?.[1];
  return uid ? `${TENCENT_LEGACY_PORTRAIT_PREFIX}${uid}.png` : null;
}

/**
 * Recursively extracts `{ names, clubHint, imageUrl, score }` player portrait candidates from arbitrary
 * Tencent PEL match-center JSON payloads (both live-harvested from `gp.qq.com` / `hpjy-op.tga.qq.com`
 * and manual DevTools exports).
 * Recognizes Tencent `icon` / `sHeadImg` / `sPhoto` fields, strips club prefixes like `杭州LGD・阿福`,
 * prioritizes the 400x400 legacy match-center headshot over the 100x100 current-season thumbnail, and
 * rejects team logos/banners.
 */
export function extractTencentPlayerPortraits(payload: unknown): ExtractedTencentPortrait[] {
  const results: ExtractedTencentPortrait[] = [];
  const seenKeys = new Set<string>();

  const scoreImageField = (key: string, url: string): number => {
    if (NON_PORTRAIT_KEY_OR_URL_REGEX.test(key) || NON_PORTRAIT_KEY_OR_URL_REGEX.test(url)) {
      return -1;
    }
    // Reject news thumbnails, article covers, and non-player Tencent assets (require `/player/` on qq.com/gtimg.cn)
    if (
      /(qq\.com|gtimg\.cn|gametalk\.qq\.com|crawler\.qq\.com|myqcloud\.com)/i.test(url) &&
      !/\/player\//i.test(url)
    ) {
      return -1;
    }
    // For generic `icon` / `pic` / `img` fields, require a player-portrait CDN path so we never grab UI icons
    if (/^(icon|pic|img|image)$/i.test(key) && !/\/player\//i.test(url)) {
      return -1;
    }
    let score = 1;
    if (HEADSHOT_PREFERRED_FIELD_REGEX.test(key)) score += 10;
    if (url.startsWith(TENCENT_LEGACY_PORTRAIT_PREFIX)) score += 34;
    else if (/res\.hpjyesport\.qq\.com\/.*\/player\/default\//i.test(url)) score -= 20;
    else if (/res\.hpjyesport\.qq\.com\/.*\/player\//i.test(url)) score += 25;
    else if (/\/player\//i.test(url)) score += 15;
    if (/2026PEL_S2/i.test(url)) score += 12;
    else if (/2026PEL/i.test(url)) score += 8;
    else if (/2025PEL/i.test(url)) score += 4;
    if (/half_?body/i.test(key)) score += 3;
    if (/full_?body|poster/i.test(key)) score -= 2;
    return score;
  };

  const visit = (node: unknown, inheritedClubHint: string | null): void => {
    if (!node || typeof node !== "object") {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item, inheritedClubHint);
      }
      return;
    }

    const record = node as Record<string, unknown>;
    const rawClubName =
      typeof record.club_name === "string"
        ? record.club_name.trim()
        : typeof record.team_name === "string"
          ? record.team_name.trim()
          : typeof record.club_id === "string"
            ? record.club_id.trim()
            : null;
    const activeClubHint = rawClubName || inheritedClubHint;

    const names: string[] = [];
    let derivedClubHint: string | null = activeClubHint;
    let bestImageUrl: string | null = null;
    let bestImageScore = -1;

    for (const [key, val] of Object.entries(record)) {
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed) continue;
        if (NAME_FIELD_REGEX.test(key) && trimmed.length <= 40 && !/^https?:\/\//i.test(trimmed)) {
          const split = splitTencentClubPrefixedName(trimmed);
          if (split.handle) {
            names.push(split.handle);
          }
          if (split.clubHint && !derivedClubHint) {
            derivedClubHint = split.clubHint;
          }
          if (split.handle !== trimmed) {
            names.push(trimmed);
          }
        } else if (
          IMAGE_URL_FIELD_REGEX.test(key) &&
          (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("//"))
        ) {
          const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
          if (
            /\.(png|jpe?g|webp)(\?|$)/i.test(normalized) ||
            /gtimg\.cn|qpic\.cn|qq\.com/i.test(normalized)
          ) {
            const score = scoreImageField(key, normalized);
            if (score > bestImageScore) {
              bestImageScore = score;
              bestImageUrl = normalized;
            }
          }
        }
      } else if (val && typeof val === "object") {
        visit(val, activeClubHint);
      }
    }

    if (names.length > 0 && bestImageUrl && bestImageScore >= 0) {
      const uniqueNames = [...new Set(names)];
      const dedupeKey = `${uniqueNames[0]?.toLowerCase() ?? ""}::${bestImageUrl}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        results.push({
          names: uniqueNames,
          clubHint: derivedClubHint,
          imageUrl: bestImageUrl,
          score: bestImageScore,
        });
      }
      // Offer the 400x400 legacy twin of a current-season thumbnail so the sharper asset wins while
      // the original stays available if the legacy path 404s for that uid.
      const legacyUrl = deriveTencentLegacyPortraitUrl(bestImageUrl);
      if (legacyUrl && legacyUrl !== bestImageUrl) {
        const legacyKey = `${uniqueNames[0]?.toLowerCase() ?? ""}::${legacyUrl}`;
        if (!seenKeys.has(legacyKey)) {
          seenKeys.add(legacyKey);
          results.push({
            names: uniqueNames,
            clubHint: derivedClubHint,
            imageUrl: legacyUrl,
            score: bestImageScore + 40,
          });
        }
      }
    }
  };

  visit(payload, null);
  // Sort highest-quality official portraits first (400x400 legacy match center > older player CDN)
  return results.sort((a, b) => b.score - a.score);
}

export interface PlayerLookupIndex {
  byId: Map<string, CandidatePlayer>;
  byHandleLower: Map<string, CandidatePlayer[]>;
  byRealNameLower: Map<string, CandidatePlayer[]>;
  byAliasLower: Map<string, CandidatePlayer[]>;
}

export function buildPlayerLookupIndex(playersList: readonly CandidatePlayer[]): PlayerLookupIndex {
  const byId = new Map<string, CandidatePlayer>();
  const byHandleLower = new Map<string, CandidatePlayer[]>();
  const byRealNameLower = new Map<string, CandidatePlayer[]>();
  const byAliasLower = new Map<string, CandidatePlayer[]>();

  const pushUnique = (
    map: Map<string, CandidatePlayer[]>,
    key: string,
    p: CandidatePlayer,
  ): void => {
    const norm = key.trim().toLowerCase();
    if (!norm) return;
    const arr = map.get(norm) ?? [];
    if (!arr.some((item) => item.id === p.id)) {
      arr.push(p);
      map.set(norm, arr);
    }
  };

  for (const p of playersList) {
    byId.set(p.id.toLowerCase(), p);
    pushUnique(byHandleLower, p.currentHandle, p);
    if (p.realNameZh) {
      pushUnique(byRealNameLower, p.realNameZh, p);
    }
    for (const al of p.aliases) {
      pushUnique(byAliasLower, al, p);
    }
  }

  return { byId, byHandleLower, byRealNameLower, byAliasLower };
}

/**
 * Resolves a filename stem or manual key (e.g. `白小纯`, `陈礼根`, `p_xc_207f5c1d`) to a
 * unique database player. Uses optional `clubHint` (e.g. `福州NV`) to disambiguate homonyms.
 * Returns `{ player: null, reason }` when ambiguous or unmatched.
 */
export function matchKeyToUniquePlayer(
  rawKey: string,
  index: PlayerLookupIndex,
  clubHint?: string | null,
): { player: CandidatePlayer | null; reason?: string } {
  const key = rawKey.trim().toLowerCase();
  if (!key) {
    return { player: null, reason: "空键名" };
  }

  const byId = index.byId.get(key);
  if (byId) {
    return { player: byId };
  }

  const clubHintLower = (clubHint ?? "").trim().toLowerCase();
  const buckets: Array<{ label: string; list: CandidatePlayer[] | undefined }> = [
    { label: "现用 ID", list: index.byHandleLower.get(key) },
    { label: "中文实名", list: index.byRealNameLower.get(key) },
    { label: "历史别名", list: index.byAliasLower.get(key) },
  ];

  for (const bucket of buckets) {
    const matches = bucket.list;
    if (!matches || matches.length === 0) continue;
    if (matches.length === 1 && matches[0]) {
      return { player: matches[0] };
    }
    // Disambiguate using clubHint (e.g. `福州NV` matches `NV`)
    if (clubHintLower) {
      const clubMatched = matches.filter((m) => {
        const code = (m.currentClubCode ?? "").toLowerCase();
        const name = (m.currentClubName ?? "").toLowerCase();
        return (
          (code.length >= 2 && clubHintLower.includes(code)) ||
          (name.length >= 2 && (clubHintLower.includes(name) || name.includes(clubHintLower)))
        );
      });
      if (clubMatched.length === 1 && clubMatched[0]) {
        return { player: clubMatched[0] };
      }
    }
    // Prefer a single active player if multiple historical entries share the handle
    const activeOnly = matches.filter((m) => m.status === "active");
    if (activeOnly.length === 1 && activeOnly[0]) {
      return { player: activeOnly[0] };
    }
    return {
      player: null,
      reason: `存在重名歧义（${bucket.label} "${rawKey}" 命中 ${matches.map((m) => `${m.currentHandle}[${m.id}]`).join(", ")}），请改用 playerId 命名`,
    };
  }

  return { player: null, reason: `未在数据库找到匹配选手 "${rawKey}"` };
}

function parseCliArgs(argv: readonly string[]): {
  activeOnly: boolean;
  refresh: boolean;
  force: boolean;
  exportOnly: boolean;
  skipGp: boolean;
  noBrowser: boolean;
  gpUrl: string | null;
  tencentJsonPath: string | null;
  limit: number | null;
} {
  let activeOnly = false;
  let refresh = false;
  let force = false;
  let exportOnly = false;
  let skipGp = false;
  let noBrowser = false;
  let gpUrl: string | null = null;
  let tencentJsonPath: string | null = null;
  let limit: number | null = null;

  for (const arg of argv) {
    if (arg === "--active-only") {
      activeOnly = true;
    } else if (arg === "--refresh") {
      refresh = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--export-only") {
      exportOnly = true;
    } else if (arg === "--skip-gp") {
      skipGp = true;
    } else if (arg === "--no-browser") {
      noBrowser = true;
    } else if (arg.startsWith("--gp-url=")) {
      gpUrl = arg.slice("--gp-url=".length).trim() || null;
    } else if (arg.startsWith("--tencent-json=")) {
      tencentJsonPath = arg.slice("--tencent-json=".length).trim() || null;
    } else if (arg.startsWith("--limit=")) {
      const n = Number.parseInt(arg.slice("--limit=".length), 10);
      if (!Number.isNaN(n) && n > 0) {
        limit = n;
      }
    }
  }

  return {
    activeOnly,
    refresh,
    force,
    exportOnly,
    skipGp,
    noBrowser,
    gpUrl,
    tencentJsonPath,
    limit,
  };
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function buildBaikeCachePath(queryKey: string): string {
  const hash = createHash("sha256").update(queryKey).digest("hex").slice(0, 14);
  return path.join(CACHE_DIR, `baike_${hash}.json`);
}

class DomesticAvatarHttpClient {
  private lastApiCallAt = 0;
  private lastImgCallAt = 0;
  public apiRequests = 0;
  public apiCacheHits = 0;
  public imageDownloads = 0;
  public consecutiveCdnFailures = 0;
  public cdnAborted = false;
  public lastCdnError = "";

  constructor(private readonly refreshMetadata: boolean) {}

  private async fetchWithTimeout(url: string, headers: Record<string, string>): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  public async queryBaikeCard(queryKey: string): Promise<BaikeLemmaCardResponse | null> {
    const cachePath = buildBaikeCachePath(queryKey);
    if (!this.refreshMetadata) {
      try {
        const raw = await readFile(cachePath, "utf-8");
        const parsed = JSON.parse(raw) as { data: BaikeLemmaCardResponse | null };
        this.apiCacheHits += 1;
        return parsed.data;
      } catch {
        // cache miss
      }
    }

    const elapsed = Date.now() - this.lastApiCallAt;
    if (this.lastApiCallAt > 0 && elapsed < MIN_API_INTERVAL_MS) {
      await sleep(MIN_API_INTERVAL_MS - elapsed);
    }
    this.lastApiCallAt = Date.now();
    this.apiRequests += 1;

    const url = `${BAIKE_OPENAPI_BASE}${encodeURIComponent(queryKey)}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await this.fetchWithTimeout(url, {
          "User-Agent": REQUEST_UA,
          Accept: "application/json",
          "Accept-Language": "zh-CN,zh;q=0.9",
        });
        if (!res.ok) {
          if (attempt === 0 && res.status >= 500) {
            await sleep(1200);
            continue;
          }
          return null;
        }
        const text = await res.text();
        let data: BaikeLemmaCardResponse | null = null;
        if (text && text.trim() !== "[]") {
          const parsed: unknown = JSON.parse(text);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const candidate = parsed as BaikeLemmaCardResponse;
            if (candidate.title) {
              data = candidate;
            }
          }
        }
        await mkdir(CACHE_DIR, { recursive: true });
        await writeFile(cachePath, JSON.stringify({ queryKey, data }, null, 2), "utf-8");
        return data;
      } catch {
        if (attempt === 0) {
          await sleep(1000);
          continue;
        }
        return null;
      }
    }
    return null;
  }

  public async downloadRasterImage(
    primaryUrl: string,
    fallbackUrl?: string,
  ): Promise<{ buffer: Buffer; ext: AvatarRasterExt; finalUrl: string }> {
    const urls =
      fallbackUrl && fallbackUrl !== primaryUrl ? [primaryUrl, fallbackUrl] : [primaryUrl];
    let lastError: Error | null = null;

    for (const url of urls) {
      const elapsed = Date.now() - this.lastImgCallAt;
      if (this.lastImgCallAt > 0 && elapsed < MIN_IMG_INTERVAL_MS) {
        await sleep(MIN_IMG_INTERVAL_MS - elapsed);
      }
      this.lastImgCallAt = Date.now();
      this.imageDownloads += 1;

      try {
        const isFirstAttempt = url === urls[0];
        const headers: Record<string, string> = {
          "User-Agent": REQUEST_UA,
          Accept: "image/jpeg,image/png,image/webp,*/*;q=0.8",
        };
        if (isFirstAttempt && url.includes("gtimg.cn")) {
          headers.Referer = "https://gp.qq.com/";
        } else if (!isFirstAttempt && url.includes("bcebos.com")) {
          headers.Referer = "https://baike.baidu.com/";
        }
        const res = await this.fetchWithTimeout(url, headers);
        if (!res.ok) {
          lastError = new Error(`HTTP ${res.status} (${url.slice(0, 80)})`);
          continue;
        }
        const buffer = Buffer.from(await res.arrayBuffer());
        const detectedExt = detectRasterExtFromBuffer(buffer);
        if (!detectedExt) {
          const guessed = deriveImageExt(url, res.headers.get("content-type"));
          lastError = new Error(`非有效图片数据（${guessed}, ${buffer.length} bytes）`);
          continue;
        }
        this.consecutiveCdnFailures = 0;
        return { buffer, ext: detectedExt, finalUrl: url };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    this.consecutiveCdnFailures += 1;
    this.lastCdnError = lastError?.message ?? "图片下载失败";
    if (this.consecutiveCdnFailures >= MAX_CONSECUTIVE_CDN_FAILURES) {
      this.cdnAborted = true;
    }
    throw lastError ?? new Error("图片下载失败");
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function buildCnManifestMarkdown(params: {
  entries: readonly CnRunEntry[];
  allActiveCount: number;
  apiRequests: number;
  apiCacheHits: number;
  imageDownloads: number;
  cdnAborted: boolean;
}): string {
  const domesticEntries = params.entries.filter(
    (e) => e.status === "domestic_hd" || e.status === "manual_hd",
  );
  const activeDomestic = domesticEntries.filter((e) => e.player.status === "active");
  const missingActive = params.entries.filter(
    (e) => e.player.status === "active" && e.status === "missing",
  );

  const lines: string[] = [
    "# PEL Lineage 国内高清定妆照资产清单（Domestic-First Avatar Manifest）",
    "",
    `- **生成时间**：\`${new Date().toISOString()}\``,
    `- **国内高清覆盖**：已落盘国内/手工高清定妆照 **\`${domesticEntries.length}\` / \`${params.entries.length}\` 人**（其中现役主力 **\`${activeDomestic.length}\` / \`${params.allActiveCount}\` 人**）`,
    `- **待补齐现役主力**：\`${missingActive.length}\` 人（已导出到 \`scripts/etl/missing-active-avatars.json\`，可直接拖图进 \`scripts/avatars-inbox/\` 后重跑 \`pnpm avatars:cn\`）`,
    `- **网络与缓存统计**：百科 OpenAPI 请求 \`${params.apiRequests}\` 次、本地缓存命中 \`${params.apiCacheHits}\` 次、图片下载 \`${params.imageDownloads}\` 次${params.cdnAborted ? "（⚠️ 连续多次图床超时，请确认本机已切国内直连后重跑）" : ""}`,
    "",
    "## 已命中并落盘的国内高清头像（按优先级排序）",
    "",
    "| # | 选手 | 实名 | 状态 | 来源层级 | 尺寸 | 文件大小 | 本地路径 | 备注 |",
    "| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :--- | :--- |",
  ];

  domesticEntries.forEach((entry, idx) => {
    const dim = entry.width && entry.height ? `${entry.width}×${entry.height}` : "-";
    const size = entry.fileSizeBytes > 0 ? formatBytes(entry.fileSizeBytes) : "-";
    lines.push(
      `| ${idx + 1} | **${entry.player.currentHandle}** | ${entry.player.realNameZh ?? "-"} | ${entry.player.status} | \`${entry.source ?? "-"}\` | ${dim} | ${size} | \`${entry.localPublicPath ?? "-"}\` | ${entry.note} |`,
    );
  });

  if (missingActive.length > 0) {
    lines.push("");
    lines.push("## 待补齐的现役主力清单（前 60 名）");
    lines.push("");
    lines.push(
      "| # | 选手 | 实名 | 当前战队 | 建议拖入文件名 (`scripts/avatars-inbox/`) | `playerId` |",
    );
    lines.push("| :---: | :--- | :--- | :---: | :--- | :--- |");
    missingActive.slice(0, 60).forEach((entry, idx) => {
      const club = entry.player.currentClubCode ?? "-";
      lines.push(
        `| ${idx + 1} | **${entry.player.currentHandle}** | ${entry.player.realNameZh ?? "-"} | ${club} | \`${entry.player.currentHandle}.jpg\` | \`${entry.player.id}\` |`,
      );
    });
  }

  lines.push("");
  return `${lines.join("\n")}\n`;
}

async function loadManualAvatarsFile(): Promise<ManualAvatarEntry[]> {
  try {
    const raw = await readFile(MANUAL_AVATARS_PATH, "utf-8");
    const parsed = JSON.parse(raw) as ManualAvatarsFile;
    if (!Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter(
      (e): e is ManualAvatarEntry =>
        Boolean(e) &&
        typeof e.player === "string" &&
        e.player.trim().length > 0 &&
        typeof e.url === "string" &&
        e.url.trim().length > 0,
    );
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const {
    activeOnly,
    refresh,
    force,
    exportOnly,
    skipGp,
    noBrowser,
    gpUrl,
    tencentJsonPath,
    limit,
  } = parseCliArgs(process.argv.slice(2));
  await mkdir(AVATARS_PUBLIC_DIR, { recursive: true });
  await mkdir(INBOX_DIR, { recursive: true });

  console.log(
    `[fetch-cn-avatars] 启动国内高清定妆照抓取（activeOnly=${activeOnly}, refresh=${refresh}, force=${force}, skipGp=${skipGp}, exportOnly=${exportOnly}, tencentJson=${tencentJsonPath ?? gpUrl ?? "auto-gp.qq.com"}）...`,
  );

  const [teammateGraph, allPlayers, allAliases, allTransfers, allFranchises] = await Promise.all([
    getTeammateGraphData(),
    db.select().from(players),
    db.select().from(playerAliases),
    db.select({ playerId: transfers.playerId }).from(transfers),
    db.select().from(franchises),
  ]);

  const franchiseById = new Map(allFranchises.map((f) => [f.id, f]));
  const teammateCountById = new Map<string, number>();
  for (const node of teammateGraph.nodes) {
    teammateCountById.set(node.id, node.teammateCount);
  }
  const transferCountById = new Map<string, number>();
  for (const tr of allTransfers) {
    transferCountById.set(tr.playerId, (transferCountById.get(tr.playerId) ?? 0) + 1);
  }
  const aliasesByPlayerId = new Map<string, string[]>();
  for (const al of allAliases) {
    const arr = aliasesByPlayerId.get(al.playerId) ?? [];
    arr.push(al.alias);
    aliasesByPlayerId.set(al.playerId, arr);
  }

  const allCandidates: CandidatePlayer[] = allPlayers
    .map((p) => {
      const teammateCount = teammateCountById.get(p.id) ?? 0;
      const transferCount = transferCountById.get(p.id) ?? 0;
      const club = p.currentFranchiseId ? franchiseById.get(p.currentFranchiseId) : undefined;
      return {
        id: p.id,
        liquipediaSlug: p.liquipediaSlug,
        currentHandle: p.currentHandle,
        realNameZh: p.realNameZh ?? null,
        realNamePinyin: p.realNamePinyin ?? null,
        primaryRole: p.primaryRole,
        status: p.status,
        currentFranchiseId: p.currentFranchiseId ?? null,
        currentClubCode: club?.canonicalCode ?? null,
        currentClubName: club?.canonicalNameZh ?? null,
        aliases: aliasesByPlayerId.get(p.id) ?? [],
        teammateCount,
        transferCount,
        priorityScore: (p.status === "active" ? 1000 : 0) + teammateCount + transferCount,
      };
    })
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
      return a.currentHandle.localeCompare(b.currentHandle);
    });

  const lookupIndex = buildPlayerLookupIndex(allCandidates);
  const sourcesRegistry: AvatarSourceRegistry = await loadAvatarSources();
  const httpClient = new DomesticAvatarHttpClient(refresh);
  const resultByPlayerId = new Map<string, CnRunEntry>();

  const recordWin = async (params: {
    player: CandidatePlayer;
    source: AvatarSourceTier;
    buffer: Buffer;
    ext: AvatarRasterExt;
    originTitle: string | null;
    originUrl: string | null;
    width: number | null;
    height: number | null;
    note: string;
  }): Promise<void> => {
    const { publicPath } = await writePlayerAvatarFile(params.player.id, params.ext, params.buffer);
    sourcesRegistry[params.player.id] = {
      playerId: params.player.id,
      handle: params.player.currentHandle,
      source: params.source,
      localPublicPath: publicPath,
      originTitle: params.originTitle,
      originUrl: params.originUrl,
      width: params.width,
      height: params.height,
      fileSizeBytes: params.buffer.length,
      updatedAt: new Date().toISOString(),
    };
    resultByPlayerId.set(params.player.id, {
      player: params.player,
      source: params.source,
      localPublicPath: publicPath,
      originTitle: params.originTitle,
      originUrl: params.originUrl,
      width: params.width,
      height: params.height,
      fileSizeBytes: params.buffer.length,
      status:
        params.source === "manual_inbox" || params.source === "manual_url"
          ? "manual_hd"
          : "domestic_hd",
      note: params.note,
    });
  };

  // =========================================================================
  // Stage 1: Local Manual Inbox (scripts/avatars-inbox/) — Priority 100
  // =========================================================================
  let inboxImported = 0;
  try {
    const inboxFiles = await readdir(INBOX_DIR);
    for (const filename of inboxFiles) {
      const extLower = path.extname(filename).toLowerCase();
      if (!AVATAR_RASTER_EXTS.includes(extLower as AvatarRasterExt)) {
        continue;
      }
      const stem = path.parse(filename).name;
      const { player, reason } = matchKeyToUniquePlayer(stem, lookupIndex);
      if (!player) {
        console.warn(`[fetch-cn-avatars] [inbox 跳过] ${filename}: ${reason ?? "未匹配"}`);
        continue;
      }
      const fullPath = path.join(INBOX_DIR, filename);
      const buffer = await readFile(fullPath);
      const detectedExt = detectRasterExtFromBuffer(buffer);
      if (!detectedExt) {
        console.warn(`[fetch-cn-avatars] [inbox 跳过] ${filename}: 不是有效的 PNG/JPG/WebP 图片`);
        continue;
      }
      await recordWin({
        player,
        source: "manual_inbox",
        buffer,
        ext: detectedExt,
        originTitle: filename,
        originUrl: `local://scripts/avatars-inbox/${filename}`,
        width: null,
        height: null,
        note: `本地收件箱导入（${filename}）`,
      });
      inboxImported += 1;
      console.log(`[fetch-cn-avatars] [1/4 inbox] ✅ ${player.currentHandle} <- ${filename}`);
    }
  } catch {
    // inbox empty or unreadable
  }

  // =========================================================================
  // Stage 2: Manual URL/Path Overrides (scripts/etl/manual-avatars.json) — Priority 95
  // =========================================================================
  const manualEntries = await loadManualAvatarsFile();
  let manualImported = 0;
  for (const item of manualEntries) {
    const { player, reason } = matchKeyToUniquePlayer(item.player, lookupIndex);
    if (!player) {
      console.warn(
        `[fetch-cn-avatars] [manual-avatars 跳过] ${item.player}: ${reason ?? "未匹配"}`,
      );
      continue;
    }
    const existingTier = sourcesRegistry[player.id]?.source;
    if (
      !shouldReplaceAvatarSource(existingTier, "manual_url", {
        allowSameTierRefresh: refresh,
        force,
      })
    ) {
      continue;
    }

    try {
      if (/^https?:\/\//i.test(item.url)) {
        if (exportOnly) continue;
        const { buffer, ext, finalUrl } = await httpClient.downloadRasterImage(item.url);
        await recordWin({
          player,
          source: "manual_url",
          buffer,
          ext,
          originTitle: item.note ?? item.player,
          originUrl: finalUrl,
          width: null,
          height: null,
          note: item.note ? `手工直链（${item.note}）` : "手工直链高清照",
        });
      } else {
        const localFile = path.isAbsolute(item.url) ? item.url : path.resolve(REPO_ROOT, item.url);
        const buffer = await readFile(localFile);
        const detectedExt = detectRasterExtFromBuffer(buffer);
        if (!detectedExt) {
          throw new Error("非有效 PNG/JPG/WebP 图片");
        }
        await recordWin({
          player,
          source: "manual_url",
          buffer,
          ext: detectedExt,
          originTitle: path.basename(localFile),
          originUrl: item.url,
          width: null,
          height: null,
          note: item.note ? `手工本地图（${item.note}）` : "手工本地高清照",
        });
      }
      manualImported += 1;
      console.log(`[fetch-cn-avatars] [2/4 manual] ✅ ${player.currentHandle} <- ${item.url}`);
    } catch (err) {
      console.warn(
        `[fetch-cn-avatars] [2/4 manual 失败] ${player.currentHandle}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // =========================================================================
  // Stage 3: Tencent PEL Official Match Center (`gp.qq.com`) — Priority 80 (BEFORE Baidu Baike!)
  // Automatically harvests live JSON from `gp.qq.com` (static + local headless Edge/Chrome passive XHR)
  // OR imports an explicit `--tencent-json=<path>` snapshot.
  // =========================================================================
  let tencentImported = 0;
  if (!exportOnly && !skipGp) {
    let gpPayloads: unknown[] = [];

    if (tencentJsonPath) {
      const resolvedJsonPath = path.isAbsolute(tencentJsonPath)
        ? tencentJsonPath
        : path.resolve(process.cwd(), tencentJsonPath);
      const rawJson = await readFile(resolvedJsonPath, "utf-8");
      const parsedJson = parseJsonOrJsonp(rawJson);
      if (parsedJson) {
        gpPayloads = [parsedJson];
      }
      console.log(`[fetch-cn-avatars] [3/4 腾讯官方] 读取指定官方 JSON: ${resolvedJsonPath}`);
    } else {
      let snapshot: GpHarvestSnapshot | null = null;
      if (!refresh) {
        try {
          const cachedRaw = await readFile(GP_OFFICIAL_CACHE_PATH, "utf-8");
          const parsedCache = JSON.parse(cachedRaw) as GpHarvestSnapshot;
          if (Array.isArray(parsedCache.sources) && parsedCache.sources.length > 0) {
            snapshot = parsedCache;
            console.log(
              `[fetch-cn-avatars] [3/4 腾讯官方] 复用本地缓存官方 JSON（${parsedCache.sources.length} 个接口响应，传 --refresh 可重新抓取 gp.qq.com）`,
            );
          }
        } catch {
          // cache miss -> harvest live
        }
      }

      if (!snapshot) {
        console.log(
          "[fetch-cn-avatars] [3/4 腾讯官方] 正在自动访问 gp.qq.com 捕获并保存官方选手 JSON（优先级高于百度百科）...",
        );
        try {
          snapshot = await harvestGpOfficialJson({
            savePath: GP_OFFICIAL_CACHE_PATH,
            ...(gpUrl ? { entryUrls: [gpUrl] } : {}),
            enableBrowser: !noBrowser,
          });
          console.log(
            `[fetch-cn-avatars] [3/4 腾讯官方] gp.qq.com 捕获完成：命中 ${snapshot.sources.length} 份官方数据，已保存至 ${GP_OFFICIAL_CACHE_PATH}`,
          );
          if (snapshot.warnings.length > 0) {
            for (const w of snapshot.warnings) {
              console.warn(`[fetch-cn-avatars] [3/4 腾讯官方提示] ${w}`);
            }
          }
        } catch (err) {
          console.warn(
            `[fetch-cn-avatars] [3/4 腾讯官方跳过] 自动捕获 gp.qq.com 失败（${err instanceof Error ? err.message : String(err)}），将继续执行百度百科抓取。`,
          );
        }
      }

      if (snapshot && snapshot.sources.length > 0) {
        gpPayloads = snapshot.sources.map((s) => s.payload);
      }
    }

    const extracted: ExtractedTencentPortrait[] = [];
    for (const payload of gpPayloads) {
      extracted.push(...extractTencentPlayerPortraits(payload));
    }
    // Re-sort combined payloads so 2026PEL_S2 res.hpjyesport.qq.com PNGs always beat older game.gtimg.cn images
    extracted.sort((a, b) => b.score - a.score);

    // Deduplicate to best official portrait per matched DB player
    const bestOfficialByPlayerId = new Map<
      string,
      { player: CandidatePlayer; candidate: ExtractedTencentPortrait }
    >();
    for (const candidate of extracted) {
      let matchedPlayer: CandidatePlayer | null = null;
      for (const name of candidate.names) {
        const { player } = matchKeyToUniquePlayer(name, lookupIndex, candidate.clubHint);
        if (player) {
          matchedPlayer = player;
          break;
        }
      }
      if (!matchedPlayer) continue;
      if (!bestOfficialByPlayerId.has(matchedPlayer.id)) {
        bestOfficialByPlayerId.set(matchedPlayer.id, { player: matchedPlayer, candidate });
      }
    }

    if (extracted.length > 0) {
      console.log(
        `[fetch-cn-avatars] [3/4 腾讯官方] 解析出 ${extracted.length} 条官方候选，精准匹配数据库 ${bestOfficialByPlayerId.size} 名选手，开始优先下载入库...`,
      );
    }

    for (const { player: matchedPlayer, candidate } of bestOfficialByPlayerId.values()) {
      const existingTier = sourcesRegistry[matchedPlayer.id]?.source;
      if (
        !shouldReplaceAvatarSource(existingTier, "cn_official", {
          allowSameTierRefresh: refresh,
          force,
        })
      ) {
        continue;
      }

      try {
        const { buffer, ext, finalUrl } = await httpClient.downloadRasterImage(candidate.imageUrl);
        const seasonTag = /2026PEL_S2/i.test(finalUrl)
          ? "2026 PEL 夏季赛官方定妆照"
          : /2026PEL/i.test(finalUrl)
            ? "2026 PEL 官方定妆照"
            : "腾讯 gp.qq.com PEL 官方定妆照";
        await recordWin({
          player: matchedPlayer,
          source: "cn_official",
          buffer,
          ext,
          originTitle: candidate.names[0] ?? matchedPlayer.currentHandle,
          originUrl: finalUrl,
          width: null,
          height: null,
          note: `${seasonTag}（${candidate.clubHint ?? "PEL"}）`,
        });
        tencentImported += 1;
        console.log(
          `[fetch-cn-avatars] [3/4 腾讯官方] ✅ ${matchedPlayer.currentHandle} <- ${finalUrl}`,
        );
      } catch (err) {
        console.warn(
          `[fetch-cn-avatars] [3/4 腾讯官方失败] ${matchedPlayer.currentHandle}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // =========================================================================
  // Stage 4: Baidu Baike Official OpenAPI (BaikeLemmaCardApi) — Priority 70
  // =========================================================================
  const scopedTargets = allCandidates
    .filter((p) => (activeOnly ? p.status === "active" : true))
    .slice(0, limit ?? allCandidates.length);

  if (!exportOnly) {
    console.log(
      `[fetch-cn-avatars] [4/4 百度百科 OpenAPI] 开始扫描 ${scopedTargets.length} 名选手（优先现役主力，带严格和平精英/PEL防串脸校验）...`,
    );
  }

  let baikeImported = 0;
  for (let i = 0; i < scopedTargets.length; i += 1) {
    const player = scopedTargets[i];
    if (!player) continue;

    if (resultByPlayerId.has(player.id)) {
      continue;
    }

    const existingRecord = sourcesRegistry[player.id];
    const existingLocal = await findExistingLocalAvatar(player.id);

    // Reuse an existing domestic/manual portrait, unless it is a sub-HD thumbnail: a blurry
    // `cn_official` headshot must not block the sharper 百科 candidate looked up below.
    const existingWidthPx = existingLocal
      ? ((await readLocalAvatarWidthPx(existingLocal.filePath)) ?? existingRecord?.width ?? null)
      : null;
    const existingIsSubHd = existingWidthPx !== null && existingWidthPx < LOW_RES_AVATAR_WIDTH_PX;

    if (
      existingRecord &&
      existingLocal &&
      !existingIsSubHd &&
      isDomesticOrManualSource(existingRecord.source) &&
      !shouldReplaceAvatarSource(existingRecord.source, "cn_baike", {
        allowSameTierRefresh: refresh,
        force,
      })
    ) {
      resultByPlayerId.set(player.id, {
        player,
        source: existingRecord.source,
        localPublicPath: existingLocal.publicPath,
        originTitle: existingRecord.originTitle,
        originUrl: existingRecord.originUrl,
        width: existingRecord.width,
        height: existingRecord.height,
        fileSizeBytes: existingLocal.sizeBytes,
        status:
          existingRecord.source === "manual_inbox" || existingRecord.source === "manual_url"
            ? "manual_hd"
            : "domestic_hd",
        note: `已有国内高清头像（${existingRecord.source}，跳过重复下载）`,
      });
      continue;
    }

    if (exportOnly || httpClient.cdnAborted) {
      resultByPlayerId.set(player.id, {
        player,
        source: existingRecord?.source ?? null,
        localPublicPath: existingLocal?.publicPath ?? null,
        originTitle: existingRecord?.originTitle ?? null,
        originUrl: existingRecord?.originUrl ?? null,
        width: existingRecord?.width ?? null,
        height: existingRecord?.height ?? null,
        fileSizeBytes: existingLocal?.sizeBytes ?? 0,
        status: existingLocal ? "kept_existing" : "missing",
        note: httpClient.cdnAborted
          ? "连续图床下载超时中止（请确认已切国内直连网络后重跑）"
          : "仅导出清单模式",
      });
      continue;
    }

    // Build ordered query keys: realNameZh -> currentHandle -> non-trivial Chinese/Latin aliases
    const queryKeys: string[] = [];
    if (player.realNameZh) queryKeys.push(player.realNameZh.trim());
    if (player.currentHandle.length >= 2 || /[\u4e00-\u9fff]/.test(player.currentHandle)) {
      queryKeys.push(player.currentHandle.trim());
    }
    for (const al of player.aliases) {
      const trimmed = al.trim();
      if (
        trimmed.length >= 2 &&
        !/^[a-z0-9]{1,2}$/i.test(trimmed) &&
        !queryKeys.includes(trimmed)
      ) {
        queryKeys.push(trimmed);
      }
    }

    let matchedCard: BaikeLemmaCardResponse | null = null;
    for (const key of queryKeys.slice(0, 4)) {
      const card = await httpClient.queryBaikeCard(key);
      if (card?.image && isVerifiedPelBaikeCard(card, player, player.aliases)) {
        const w = card.imageWidth ?? 0;
        const h = card.imageHeight ?? 0;
        if ((w > 0 && w < 120) || (h > 0 && h < 120)) {
          continue;
        }
        matchedCard = card;
        break;
      }
    }

    if (!matchedCard?.image) {
      resultByPlayerId.set(player.id, {
        player,
        source: existingRecord?.source ?? null,
        localPublicPath: existingLocal?.publicPath ?? null,
        originTitle: existingRecord?.originTitle ?? null,
        originUrl: existingRecord?.originUrl ?? null,
        width: existingRecord?.width ?? null,
        height: existingRecord?.height ?? null,
        fileSizeBytes: existingLocal?.sizeBytes ?? 0,
        status: existingLocal ? "kept_existing" : "missing",
        note: existingLocal
          ? "百科未命中默认词条，保留已有本地头像"
          : "百科 OpenAPI 未命中（可能存在同名消歧页，可拖图进 scripts/avatars-inbox/）",
      });
      continue;
    }

    const { preferredUrl, fallbackUrl } = buildBosPortraitDownloadUrls(matchedCard.image);
    try {
      const { buffer, ext, finalUrl } = await httpClient.downloadRasterImage(
        preferredUrl,
        fallbackUrl,
      );
      const desc = stripHtmlTags(matchedCard.desc ?? "");
      await recordWin({
        player,
        source: "cn_baike",
        buffer,
        ext,
        originTitle: matchedCard.title ?? player.currentHandle,
        originUrl: finalUrl,
        width: matchedCard.imageWidth ?? null,
        height: matchedCard.imageHeight ?? null,
        note: `百度百科高清照（${matchedCard.title ?? ""}${desc ? ` · ${desc.slice(0, 22)}` : ""}）`,
      });
      baikeImported += 1;
      console.log(
        `[fetch-cn-avatars] [4/4 百科 ${i + 1}/${scopedTargets.length}] ✅ ${player.currentHandle} (${player.realNameZh ?? "-"}) -> ${matchedCard.title} (${matchedCard.imageWidth ?? "?"}×${matchedCard.imageHeight ?? "?"}, ${formatBytes(buffer.length)})`,
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn(`[fetch-cn-avatars] [4/4 百科下载失败] ${player.currentHandle}: ${errMsg}`);
      resultByPlayerId.set(player.id, {
        player,
        source: existingRecord?.source ?? null,
        localPublicPath: existingLocal?.publicPath ?? null,
        originTitle: existingRecord?.originTitle ?? null,
        originUrl: existingRecord?.originUrl ?? null,
        width: existingRecord?.width ?? null,
        height: existingRecord?.height ?? null,
        fileSizeBytes: existingLocal?.sizeBytes ?? 0,
        status: existingLocal ? "kept_existing" : "missing",
        note: `百科命中但图床下载失败（${errMsg.slice(0, 50)}）`,
      });
    }
  }

  // =========================================================================
  // Stage 5: Save Source Registry, Sync DB, Write Manifest & Missing Active JSON
  // =========================================================================
  await saveAvatarSources(sourcesRegistry);

  let dbUpdatedCount = 0;
  for (const entry of resultByPlayerId.values()) {
    if (entry.status === "domestic_hd" || entry.status === "manual_hd") {
      await db
        .update(players)
        .set({ avatarUrl: entry.localPublicPath })
        .where(eq(players.id, entry.player.id));
      dbUpdatedCount += 1;
    }
  }

  const orderedResults: CnRunEntry[] = scopedTargets.map((p) => {
    return (
      resultByPlayerId.get(p.id) ?? {
        player: p,
        source: null,
        localPublicPath: null,
        originTitle: null,
        originUrl: null,
        width: null,
        height: null,
        fileSizeBytes: 0,
        status: "missing",
        note: "未处理",
      }
    );
  });

  const allActiveCount = allCandidates.filter((p) => p.status === "active").length;
  const manifestMd = buildCnManifestMarkdown({
    entries: orderedResults,
    allActiveCount,
    apiRequests: httpClient.apiRequests,
    apiCacheHits: httpClient.apiCacheHits,
    imageDownloads: httpClient.imageDownloads,
    cdnAborted: httpClient.cdnAborted,
  });
  await writeFile(CN_MANIFEST_PATH, manifestMd, "utf-8");

  // Export still-missing active players (no domestic/manual portrait yet) for easy inbox drop-in or domestic agent handoff
  const missingActiveExport = allCandidates
    .filter((p) => {
      if (p.status !== "active") return false;
      const src = sourcesRegistry[p.id]?.source;
      return !isDomesticOrManualSource(src);
    })
    .map((p) => ({
      playerId: p.id,
      currentHandle: p.currentHandle,
      realNameZh: p.realNameZh,
      primaryRole: p.primaryRole,
      currentClubCode: p.currentClubCode,
      currentClubName: p.currentClubName,
      aliases: p.aliases,
      suggestedInboxFile: `scripts/avatars-inbox/${p.currentHandle}.jpg`,
      targetPublicFile: `apps/web/public/avatars/players/${p.id}.jpg`,
    }));

  await writeFile(
    MISSING_ACTIVE_JSON_PATH,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        instruction:
          "将选手高清大头照/定妆照保存为 suggestedInboxFile（或直接保存为 targetPublicFile），然后运行 pnpm avatars:cn 即可自动校验、覆盖并同步入库。",
        totalActivePlayers: allActiveCount,
        missingDomesticActiveCount: missingActiveExport.length,
        players: missingActiveExport,
      },
      null,
      2,
    )}\n`,
    "utf-8",
  );

  console.log("");
  console.log("[fetch-cn-avatars] ================= 执行汇总 =================");
  console.log(`  1. 本地收件箱 (scripts/avatars-inbox/): ${inboxImported} 张`);
  console.log(`  2. 手工直链 (manual-avatars.json):      ${manualImported} 张`);
  console.log(`  3. 腾讯官方 JSON (--tencent-json):      ${tencentImported} 张`);
  console.log(`  4. 百度百科 OpenAPI (新下载):           ${baikeImported} 张`);
  console.log(`  5. 已同步更新 PostgreSQL players:       ${dbUpdatedCount} 人`);
  console.log(`  6. 详细清单已生成: ${CN_MANIFEST_PATH}`);
  console.log(
    `  7. 待补齐现役清单: ${MISSING_ACTIVE_JSON_PATH} (${missingActiveExport.length} 人)`,
  );
  if (httpClient.cdnAborted) {
    console.warn(
      `\n⚠️ 检测到图床连续下载失败（最后错误: ${httpClient.lastCdnError}），已提前中止；百科元数据已缓存在 scripts/.cache/，排查后重跑 \`pnpm avatars:cn\` 会直接续传下载。`,
    );
  }
}

const isMainModule =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  main()
    .catch((err: unknown) => {
      console.error("[fetch-cn-avatars] Fatal error:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb();
    });
}
