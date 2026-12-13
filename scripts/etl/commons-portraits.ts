import { PEL_FRANCHISES } from "./pel-franchises.js";

const COMMONS_PORTRAIT_ALLOWLIST_EXCEPTIONS = new Set([
  "pel_2021_s3_大泉_2021_lightmode.jpg",
  "pel_s3_2021_86_2021_lightmode.jpg",
]);

const VALID_IMAGE_EXT_RE = /\.(?:jpg|jpeg|png|webp)$/i;

const NON_PORTRAIT_ASSET_RE =
  /(allmode|darkmode|lightmode|logo|icon|banner|trophy|medal|cup|award|flag|emblem|badge|crest|jersey|kit|schedule|bracket|format|placeholder|silhouette|no[\s_-]?image|default[\s_-]?(?:player|avatar)|headshot\.)/i;

const NON_PUBGM_ESPORTS_RE =
  /(?:^|[\s_-])(kpl|worlds|msi|vct|valorant|pcl|pgc|pgs|dota|international|ti\d{1,2}|hok|kwc|kic|pkl|hcs|identity[\s_-]?v|horizoncup|apex|msc|challenger[\s_-]?cup|first[\s_-]?stand|lpl|ldl|lck|lec|lcs|owl|contenders|csgo|cs2|iem|esl|pgl|blast|rlcs|r6|cfpl|cfs|naraka|tft|ufc|wild[\s_-]?rift|wrl|mpl|ewc[\s_-]?(?:lol|dota|cs|val|hok)|pnc|pmrc)(?:[\s_\-.]|$)/i;

const GROUP_OR_NON_PLAYER_RE =
  /(?:^|[\s_-])(roster|squad|team[\s_-]?photo|lineup|group[\s_-]?photo|stage|arena|venue|casters?|hosts?|champions?|winners?|interview|press)(?:[\s_\-.]|$)/i;

const PUBGM_TOURNAMENT_TOKEN_RE =
  /^(?:pel|pels[1-4]|pmgc|pmwi|pmwc|pec|pubgm|pubgmobile|pen|peacekeeper)$/i;

const NOISE_TOKEN_RE =
  /^(?:pel|pels[1-4]|pmgc|pmwi|pmwc|pmco|pmpl|pmgo|pec|pubgm|pubg|mobile|pen|peacekeeper|s[1-4]|season|spring|summer|fall|autumn|winter|finals?|grand|league|pro|cn|china|esports?|gaming|team|club|lightmode|photo|portrait|player|coach|cn|20\d{2})$/i;

const CLUB_TOKEN_TO_FRANCHISE_ID: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const f of PEL_FRANCHISES) {
    const keys = [f.id, f.canonicalCode, f.canonicalNameEn, ...f.liquipediaAliases];
    for (const raw of keys) {
      const compact = raw.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
      if (compact.length >= 2) {
        map.set(compact, f.id);
      }
    }
  }
  // Extra Commons shorthand variants
  const extras: Array<[string, string]> = [
    ["nova", "nv"],
    ["nv", "nv"],
    ["jde", "jdg"],
    ["jdg", "jdg"],
    ["weibo", "wbg"],
    ["wbg", "wbg"],
    ["tianba", "tianba"],
    ["tb", "tianba"],
    ["titan", "tec"],
    ["tec", "tec"],
    ["regans", "rsg"],
    ["rsg", "rsg"],
    ["tongjiabao", "tjb"],
    ["tjb", "tjb"],
    ["thundertalk", "tt"],
    ["tt", "tt"],
    ["thechosen", "tc"],
    ["tc", "tc"],
    ["sixtwoeight", "ste"],
    ["ste", "ste"],
    ["fourangrymen", "4am"],
    ["4am", "4am"],
    ["allgamers", "ag"],
    ["ag", "ag"],
    ["lgd", "lgd"],
    ["kone", "kone"],
    ["rw", "rw"],
    ["ksg", "ksg"],
    ["act", "act"],
    ["st", "st"],
    ["showtime", "st"],
    ["jt", "jt"],
    ["jteam", "jt"],
    ["pai", "pai"],
    ["teampai", "pai"],
    ["vs", "vs"],
    ["vision", "vs"],
    ["hhg", "hhg"],
    ["ltg", "ltg"],
    ["crab", "crab"],
    ["etk", "etk"],
    ["sr", "sr"],
    ["sixrabbits", "sr"],
    ["drg", "drg"],
    ["kbg", "kbg"],
    ["keepbest", "kbg"],
    ["wolves", "wolves"],
    ["pero", "pero"],
    ["smg", "smg"],
    ["dkg", "dkg"],
    ["dakun", "dkg"],
    ["q9", "q9"],
    ["qingjiu", "q9"],
    ["rng", "rng"],
    ["tg", "tg"],
    ["teamgame", "tg"],
    ["yql", "yql"],
    ["yiqilang", "yql"],
    ["elg", "elg"],
    ["gm5", "gm5"],
    ["lge", "lge"],
  ];
  for (const [k, v] of extras) {
    map.set(k, v);
  }
  return map;
})();

export function normalizePortraitToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

export function isValidPubgmPortraitFilename(rawFilename: string): boolean {
  const filename = rawFilename.replace(/^File:/i, "").trim();
  if (!filename || !VALID_IMAGE_EXT_RE.test(filename)) {
    return false;
  }
  const canonicalKey = filename.toLowerCase().replace(/\s+/g, "_");
  if (COMMONS_PORTRAIT_ALLOWLIST_EXCEPTIONS.has(canonicalKey)) {
    return true;
  }
  if (NON_PORTRAIT_ASSET_RE.test(filename)) {
    return false;
  }
  if (NON_PUBGM_ESPORTS_RE.test(filename)) {
    return false;
  }
  if (GROUP_OR_NON_PLAYER_RE.test(filename)) {
    return false;
  }
  return true;
}

export interface ParsedCommonsPortraitFile {
  filename: string;
  year: number | null;
  hasPubgmMarker: boolean;
  clubIds: ReadonlySet<string>;
  identityTokens: readonly string[];
  joinedIdentity: string;
}

export function parseCommonsPortraitFilename(
  rawFilename: string,
): ParsedCommonsPortraitFile | null {
  const filename = rawFilename.replace(/^File:/i, "").trim();
  if (!isValidPubgmPortraitFilename(filename)) {
    return null;
  }

  const stem = filename.replace(VALID_IMAGE_EXT_RE, "");
  const rawParts = stem
    .split(/[\s_\-()]+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  let year: number | null = null;
  let hasPubgmMarker = false;
  const clubIds = new Set<string>();
  const nonNoiseTokens: string[] = [];

  for (const part of rawParts) {
    const lower = part.toLowerCase();
    const yearMatch = lower.match(/^(20(?:1[89]|2[0-6]))$/);
    if (yearMatch?.[1]) {
      const y = Number.parseInt(yearMatch[1], 10);
      if (year === null || y > year) {
        year = y;
      }
      continue;
    }
    if (PUBGM_TOURNAMENT_TOKEN_RE.test(lower)) {
      hasPubgmMarker = true;
      continue;
    }
    if (NOISE_TOKEN_RE.test(lower)) {
      continue;
    }
    nonNoiseTokens.push(part);
  }

  // Peel club tokens only when at least one remaining token can identify the player
  const identityTokens: string[] = [];
  for (let i = 0; i < nonNoiseTokens.length; i += 1) {
    const token = nonNoiseTokens[i] ?? "";
    const norm = normalizePortraitToken(token);
    if (!norm) continue;

    const clubId = CLUB_TOKEN_TO_FRANCHISE_ID.get(norm);
    const hasOtherTokens = nonNoiseTokens.length > 1;
    // Detect club token if it appears with another token (e.g. "JDE YDD", "4AM Suk", "STE Wyy")
    if (
      clubId &&
      hasOtherTokens &&
      (identityTokens.length === 0 || i < nonNoiseTokens.length - 1)
    ) {
      clubIds.add(clubId);
      continue;
    }
    identityTokens.push(norm);
  }

  if (identityTokens.length === 0) {
    return null;
  }

  return {
    filename,
    year,
    hasPubgmMarker,
    clubIds,
    identityTokens,
    joinedIdentity: identityTokens.join(""),
  };
}

export interface CommonsMatchPlayerInput {
  id: string;
  currentHandle: string;
  liquipediaSlug: string;
  aliases: readonly string[];
  franchiseIds: ReadonlySet<string>;
  isHomonym: boolean;
}

export interface CommonsPortraitMatch {
  filename: string;
  score: number;
  matchedClub: boolean;
}

export interface CommonsPortraitIndex {
  files: readonly ParsedCommonsPortraitFile[];
  byToken: ReadonlyMap<string, readonly ParsedCommonsPortraitFile[]>;
}

export function buildCommonsPortraitIndex(rawFilenames: readonly string[]): CommonsPortraitIndex {
  const seen = new Set<string>();
  const files: ParsedCommonsPortraitFile[] = [];
  const byToken = new Map<string, ParsedCommonsPortraitFile[]>();

  for (const raw of rawFilenames) {
    const cleaned = raw.replace(/^File:/i, "").trim();
    const dedupeKey = cleaned.toLowerCase().replace(/\s+/g, "_");
    if (!cleaned || seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    const parsed = parseCommonsPortraitFilename(cleaned);
    if (!parsed) {
      continue;
    }
    files.push(parsed);

    const indexKeys = new Set<string>([parsed.joinedIdentity, ...parsed.identityTokens]);
    for (const key of indexKeys) {
      if (!key) continue;
      let list = byToken.get(key);
      if (!list) {
        list = [];
        byToken.set(key, list);
      }
      list.push(parsed);
    }
  }

  return { files, byToken };
}

export function matchCommonsPortraitForPlayer(
  player: CommonsMatchPlayerInput,
  index: CommonsPortraitIndex,
): CommonsPortraitMatch | null {
  const primaryKeys = new Set<string>();
  const aliasKeys = new Set<string>();

  const handleNorm = normalizePortraitToken(player.currentHandle);
  const slugNorm = normalizePortraitToken(player.liquipediaSlug);
  if (handleNorm) primaryKeys.add(handleNorm);
  if (slugNorm) primaryKeys.add(slugNorm);

  for (const alias of player.aliases) {
    const norm = normalizePortraitToken(alias);
    if (norm && !primaryKeys.has(norm)) {
      aliasKeys.add(norm);
    }
  }

  const allKeys = [...primaryKeys, ...aliasKeys];
  if (allKeys.length === 0) {
    return null;
  }

  const candidateSet = new Set<ParsedCommonsPortraitFile>();
  for (const key of allKeys) {
    const hits = index.byToken.get(key);
    if (!hits) continue;
    for (const hit of hits) {
      candidateSet.add(hit);
    }
  }

  let best: CommonsPortraitMatch | null = null;

  for (const candidate of candidateSet) {
    const isSingleIdentity = candidate.identityTokens.length === 1;
    let matchedKey: string | null = null;
    let isPrimaryMatch = false;
    let exactWholeIdentity = false;

    for (const key of allKeys) {
      if (candidate.joinedIdentity === key) {
        matchedKey = key;
        isPrimaryMatch = primaryKeys.has(key);
        exactWholeIdentity = true;
        break;
      }
    }

    if (!matchedKey) {
      // Only allow partial token match when a PEL club was already confirmed in the filename
      // (prevents foreign org prefixes like "S2G Lost PMGO 2026 S1.png" from matching PEL players)
      if (candidate.clubIds.size === 0 || candidate.identityTokens.length > 2) {
        continue;
      }
      for (const key of allKeys) {
        if (candidate.identityTokens.includes(key)) {
          matchedKey = key;
          isPrimaryMatch = primaryKeys.has(key);
          exactWholeIdentity = false;
          break;
        }
      }
    }

    if (!matchedKey) {
      continue;
    }

    const isShortAscii = /^[a-z0-9]$/.test(matchedKey);
    const hasFileClub = candidate.clubIds.size > 0;
    let matchedClub = false;
    if (hasFileClub) {
      for (const cid of candidate.clubIds) {
        if (player.franchiseIds.has(cid)) {
          matchedClub = true;
          break;
        }
      }
      // Strict guard: if filename names a specific PEL club that this player NEVER played for, reject!
      if (!matchedClub) {
        continue;
      }
    }

    // Strict guard for homonyms (e.g. multiple Ydd entities): require club-history confirmation
    if (player.isHomonym && !matchedClub) {
      continue;
    }

    // Strict guard for 1-char ASCII keys (e.g. "9", "x"): require both PUBGM marker and club match
    if (isShortAscii && !(candidate.hasPubgmMarker && matchedClub)) {
      continue;
    }

    // Strict guard for non-PUBGM-marked files: require PEL club match + whole identity match
    if (!candidate.hasPubgmMarker && !(matchedClub && exactWholeIdentity)) {
      continue;
    }

    let score = exactWholeIdentity ? (isSingleIdentity ? 110 : 95) : 70;
    if (isPrimaryMatch) score += 15;
    if (candidate.hasPubgmMarker) score += 30;
    if (matchedClub) score += 50;
    if (candidate.year !== null) {
      score += (candidate.year - 2018) * 3;
    }

    if (score < 110) {
      continue;
    }

    if (!best || score > best.score) {
      best = {
        filename: candidate.filename,
        score,
        matchedClub,
      };
    }
  }

  return best;
}

/**
 * Pure Commons query targets for PEL / PUBG Mobile player portraits.
 * Multi-game org categories are safe because `parseCommonsPortraitFilename` + `matchCommonsPortraitForPlayer`
 * reject non-PUBGM markers and require PEL club-history confirmation.
 */
export const COMMONS_PORTRAIT_CATEGORIES: readonly string[] = [
  "Category:Files Featuring PUBG MOBILE",
  "Category:Files Featuring Six Two Eight",
  "Category:Files Featuring Regans Gaming",
  "Category:Files Featuring Tong Jia Bao Esports",
  "Category:Files Featuring Tianba",
  "Category:Files Featuring The Chosen",
  "Category:Files Featuring Da Kun Gaming",
  "Category:Files Featuring ThunderTalk Gaming",
  "Category:Files Featuring JD Esports",
  "Category:Files Featuring All Gamers",
  "Category:Files Featuring Titan Esports Club",
  "Category:Files Featuring Nova Esports",
  "Category:Files Featuring Four Angry Men",
  "Category:Files Featuring ShowTime",
  "Category:Files Featuring Team Pai",
  "Category:Files Featuring Action Culture Technology",
  "Category:Files Featuring Keep Best Gaming",
  "Category:Files Featuring KuaiShou Gaming",
  "Category:Files Featuring Qing Jiu Club",
  "Category:Files Featuring Still Moving Under Gunfire",
];

export const COMMONS_ALLIMAGES_PREFIXES: readonly string[] = [
  "PEL",
  "PMGC",
  "STE_",
  "TJB_",
  "DKG_",
  "Tianba_",
  "TC_",
  "TT_",
  "NV_",
  "AG_",
  "4AM_",
  "WBG_",
  "JDE_",
  "RSG_",
  "TEC_",
  "LGD_",
  "KONE_",
  "RNG_",
  "SMG_",
  "Q9_",
];
