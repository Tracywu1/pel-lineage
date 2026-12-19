import {
  classifyNonCoreClub,
  type DatePrecision,
  mapDateToOfficialPelSeason,
  type OfficialPelSeasonCode,
  type PersonRole,
  type TransferType,
  type WindowType,
} from "@pel/shared";
import {
  type FranchiseMatcher,
  normalizeTeamKey,
  type PelFranchiseConfig,
} from "./pel-franchises.js";

export interface NormalizedDateResult {
  normalizedDate: string | null;
  rawDateText: string;
  precision: DatePrecision;
}

export interface SeasonWindowInfo {
  seasonCode: OfficialPelSeasonCode;
  windowType: WindowType;
}

export interface SplitRealNameResult {
  realNamePinyin: string | null;
  realNameZh: string | null;
}

export interface ExtractedTemplate {
  name: string;
  raw: string;
  inner: string;
}

export interface ParsedTransferEvent {
  playerHandle: string;
  liquipediaSlug: string;
  nationality: string;
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  fromExternalTeam: string | null;
  toExternalTeam: string | null;
  rawTeam1: string;
  rawTeam2: string;
  transferDate: string;
  rawDateText: string;
  datePrecision: DatePrecision;
  seasonCode: string;
  windowType: WindowType;
  transferType: TransferType;
  personRole: PersonRole;
  roleFrom: string | null;
  roleTo: string | null;
  sourceUrl: string | null;
  sourcePage: string;
  notes: string | null;
}

export interface ParsedTournamentRosterEntry {
  franchiseId: string;
  seasonCode: OfficialPelSeasonCode;
  handle: string;
  liquipediaSlug: string;
  nationality: string;
  role: PersonRole;
}

export interface ParseTransferRowsResult {
  events: ParsedTransferEvent[];
  unmatchedTeams: string[];
  totalRowsScanned: number;
}

export interface ParsedChampionship {
  seasonCode: string;
  championshipTitle: string;
  date: string | null;
}

export interface ParsedTimelineFeeTransfer {
  playerHandle: string;
  liquipediaSlug: string;
  toFranchiseId: string;
  transferDate: string;
  rawDateText: string;
  datePrecision: DatePrecision;
  seasonCode: string;
  windowType: WindowType;
  feeCny: number;
  sourceUrl: string | null;
  sourcePage: string;
  notes: string;
}

export interface ParsedTimelineDoc {
  sourceKey: string;
  title: string;
  publishedAt: string | null;
  seasonCode: string | null;
  content: string;
  sourceUrl: string | null;
  mentionedSlugs: string[];
}

export interface ParsedSquadMember {
  handle: string;
  liquipediaSlug: string;
  realNamePinyin: string | null;
  realNameZh: string | null;
  role: PersonRole;
  squadSection: "active" | "former" | "inactive";
  joinedDate: string | null;
  joinedPrecision: DatePrecision;
  joinedRaw: string;
  leftDate: string | null;
  leftPrecision: DatePrecision;
  leftRaw: string;
}

export interface ParsedPlayerInfobox {
  canonicalTitle: string;
  id: string | null;
  localId: string | null;
  alternateIds: string[];
  realNameZh: string | null;
  realNamePinyin: string | null;
  country: string | null;
  wikiStatus: "active" | "inactive" | "retired" | null;
}

export interface ParsedOrganizationMember {
  handle: string;
  liquipediaSlug: string;
  realNamePinyin: string | null;
  realNameZh: string | null;
  role: PersonRole;
  section: "active" | "former";
  joinedDate: string | null;
}

export interface ParsedTeamPageResult {
  foundedDate: string | null;
  championships: ParsedChampionship[];
  timelineFeeTransfers: ParsedTimelineFeeTransfer[];
  timelineDocs: ParsedTimelineDoc[];
  squadMembers: ParsedSquadMember[];
  organizationMembers: ParsedOrganizationMember[];
}

const CJK_REGEX = /[\u4e00-\u9fff]/;

/**
 * Strips MediaWiki ref tags, HTML comments, and formatting artifacts from inline values.
 */
export function stripInlineRefs(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<ref\b[^>]*\/>/gi, "")
    .trim();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2015 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/**
 * Normalizes messy Liquipedia date strings such as:
 * - `2025-9-21` -> `2025-09-21` (`day`)
 * - `2020-08-??` -> `2020-08-01` (`month`)
 * - `2020-??-??` -> `2020-01-01` (`year`)
 * - `2021-04-29<ref name="..."/>` -> `2021-04-29` (`day`)
 * - `20??-??-??` -> `null` (`unknown`)
 */
export function normalizeLiquipediaDate(raw: string | undefined | null): NormalizedDateResult {
  const rawDateText = (raw ?? "").trim();
  if (rawDateText.length === 0) {
    return { normalizedDate: null, rawDateText: "", precision: "unknown" };
  }

  let cleaned = stripInlineRefs(rawDateText);

  // Infobox created fields sometimes include multi-line org + division dates:
  // e.g. `{{Org}}: 2017<br>Peace Elite:2021-10-19`
  const pelDivisionMatch = cleaned.match(/peace\s*elite\s*:\s*([^<\n]+)/i);
  if (pelDivisionMatch?.[1]) {
    cleaned = pelDivisionMatch[1].trim();
  } else if (cleaned.includes("<br")) {
    const parts = cleaned
      .split(/<br\s*\/?>/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    cleaned = parts[parts.length - 1] ?? cleaned;
  }

  // Strip prefix labels like "Organization: "
  cleaned = cleaned.replace(/^[A-Za-z\s{}]+:\s*/, "").trim();

  if (/\d{2}\?\?/.test(cleaned) || /^\?+$/.test(cleaned)) {
    return { normalizedDate: null, rawDateText, precision: "unknown" };
  }

  // Full date YYYY-M-D or YYYY-MM-DD
  const fullMatch = cleaned.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (fullMatch?.[1] && fullMatch[2] && fullMatch[3]) {
    const y = Number(fullMatch[1]);
    const m = Number(fullMatch[2]);
    const d = Number(fullMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return {
        normalizedDate: `${y}-${pad2(m)}-${pad2(d)}`,
        rawDateText,
        precision: "day",
      };
    }
  }

  // Month precision: YYYY-MM-?? or YYYY-M
  const monthMatch = cleaned.match(/(\d{4})-(\d{1,2})(?:-\?+)?(?:\b|$)/);
  if (monthMatch?.[1] && monthMatch[2]) {
    const y = Number(monthMatch[1]);
    const m = Number(monthMatch[2]);
    if (isValidCalendarDate(y, m, 1)) {
      return {
        normalizedDate: `${y}-${pad2(m)}-01`,
        rawDateText,
        precision: "month",
      };
    }
  }

  // Year precision: YYYY-??-?? or bare YYYY
  const yearMatch = cleaned.match(/\b(\d{4})(?:-\?+-\?+)?\b/);
  if (yearMatch?.[1]) {
    const y = Number(yearMatch[1]);
    if (y >= 2015 && y <= 2035) {
      return {
        normalizedDate: `${y}-01-01`,
        rawDateText,
        precision: "year",
      };
    }
  }

  return { normalizedDate: null, rawDateText, precision: "unknown" };
}

/**
 * Derives authoritative PEL `seasonCode` (strictly one of the 14 official 2021–2026 seasons)
 * and `windowType` from a normalized ISO date (`YYYY-MM-DD`).
 * Returns `null` for dates prior to the 2021-S1 transfer window (`2020-12-01`).
 */
export function deriveSeasonAndWindow(isoDate: string): SeasonWindowInfo | null {
  const official = mapDateToOfficialPelSeason(isoDate);
  if (!official) {
    return null;
  }

  const month = Number(isoDate.slice(5, 7));
  let windowType: WindowType;
  if (month === 12 || month === 1) {
    windowType = "winter";
  } else if (month === 2 || month === 3) {
    windowType = "spring";
  } else if (month === 4) {
    windowType = "mid_season";
  } else if (month === 5 || month === 6 || month === 7) {
    windowType = "summer";
  } else if (month === 8 || month === 9) {
    windowType = "fall";
  } else {
    windowType = official.defaultWindowType;
  }

  return { seasonCode: official.code, windowType };
}

/**
 * Splits Liquipedia squad `name=` values such as `Huang Chuangbin (黄创彬)` into Pinyin & Chinese name.
 */
export function splitRealName(rawName: string | undefined | null): SplitRealNameResult {
  if (!rawName) {
    return { realNamePinyin: null, realNameZh: null };
  }

  const cleaned = stripInlineRefs(rawName).replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) {
    return { realNamePinyin: null, realNameZh: null };
  }

  const parenMatch = cleaned.match(/^(.+?)\s*[（(]([^()（）]+)[)）]\s*$/);
  if (parenMatch?.[1] && parenMatch[2]) {
    const left = parenMatch[1].trim();
    const right = parenMatch[2].trim();
    if (CJK_REGEX.test(right) && !CJK_REGEX.test(left)) {
      return { realNamePinyin: left, realNameZh: right };
    }
    if (CJK_REGEX.test(left) && !CJK_REGEX.test(right)) {
      return { realNamePinyin: right, realNameZh: left };
    }
  }

  if (CJK_REGEX.test(cleaned)) {
    return { realNamePinyin: null, realNameZh: cleaned };
  }

  return { realNamePinyin: cleaned, realNameZh: null };
}

function findTemplateNameEnd(inner: string): number {
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "|" || ch === "\n" || ch === "{" || ch === "}") {
      return i;
    }
  }
  return inner.length;
}

function normalizeTemplateName(rawName: string): string {
  return rawName.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Extracts all balanced MediaWiki templates `{{...}}` from wikitext (including nested ones).
 */
export function extractBalancedTemplates(wikitext: string): ExtractedTemplate[] {
  const uncommented = wikitext.replace(/<!--[\s\S]*?-->/g, "");
  const results: ExtractedTemplate[] = [];
  const stack: number[] = [];
  let i = 0;

  while (i < uncommented.length - 1) {
    if (uncommented.slice(i, i + 3) === "{{{") {
      const closeIdx = uncommented.indexOf("}}}", i + 3);
      if (closeIdx !== -1) {
        i = closeIdx + 3;
        continue;
      }
    }

    const pair = uncommented.slice(i, i + 2);
    if (pair === "{{") {
      stack.push(i);
      i += 2;
      continue;
    }

    if (pair === "}}") {
      const start = stack.pop();
      if (start !== undefined) {
        const raw = uncommented.slice(start, i + 2);
        const inner = raw.slice(2, -2);
        const nameEnd = findTemplateNameEnd(inner);
        const name = normalizeTemplateName(inner.slice(0, nameEnd));
        if (name.length > 0 && !name.startsWith("#")) {
          results.push({ name, raw, inner });
        }
      }
      i += 2;
      continue;
    }

    i += 1;
  }

  return results;
}

/**
 * Splits a template's inner string on top-level `|` delimiters, respecting nested
 * `{{...}}`, `[[...]]`, and `<ref>...</ref>` blocks.
 */
export function parseTemplateParams(inner: string): {
  named: Map<string, string>;
  positional: string[];
} {
  const segments: string[] = [];
  let braceDepth = 0;
  let bracketDepth = 0;
  let start = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const two = inner.slice(i, i + 2);
    if (two === "{{") {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (two === "}}") {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (two === "[[") {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (two === "]]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }

    if (inner[i] === "|" && braceDepth === 0 && bracketDepth === 0) {
      segments.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(inner.slice(start));

  // Skip segment 0 (template name)
  const named = new Map<string, string>();
  const positional: string[] = [];

  for (let idx = 1; idx < segments.length; idx += 1) {
    const part = segments[idx] ?? "";
    const eqIndex = findTopLevelEquals(part);
    if (eqIndex !== -1) {
      const key = part.slice(0, eqIndex).trim().toLowerCase();
      const val = part.slice(eqIndex + 1).trim();
      if (key.length > 0) {
        named.set(key, val);
      }
    } else {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        positional.push(trimmed);
      }
    }
  }

  return { named, positional };
}

function findTopLevelEquals(segment: string): number {
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < segment.length; i += 1) {
    const two = segment.slice(i, i + 2);
    if (two === "{{") {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (two === "}}") {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (two === "[[") {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (two === "]]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (segment[i] === "=" && braceDepth === 0 && bracketDepth === 0) {
      return i;
    }
  }
  return -1;
}

/**
 * Normalizes and sanitizes Liquipedia reference URLs:
 * - Strips trailing garbage punctuation (`?`, `.`, `,`, `;`, `)`, `}`) and redundant Weibo trailing `/`
 * - Canonicalizes legacy `www.weibo.com` and `http://weibo.com` / `http://m.weibo.cn` links to `https://weibo.com` / `https://m.weibo.cn`
 * - Strips redundant tracking query parameters (`?from=page_...`) from Weibo post URLs
 * - Rewrites legacy desktop-broken `share.api.weibo.cn/...?weibo_id=<id>` links to canonical `https://m.weibo.cn/detail/<id>`
 * - Rejects desktop-broken `mapp.api.weibo.cn/fx/...` share wrappers and bare Weibo profile homepages (`/u/<uid>`)
 */
export function normalizeSourceUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) {
    return null;
  }
  let cleaned = rawUrl.trim().replace(/[?.,;)}\]]+$/g, "");
  if (!/^https?:\/\//i.test(cleaned)) {
    return null;
  }
  // Reject bare Weibo profile homepages (e.g. https://www.weibo.com/u/6637426679)
  if (/^https?:\/\/(www\.|m\.)?weibo\.(com|cn)\/u\/\d+\/?$/i.test(cleaned)) {
    return null;
  }
  // Reject broken mobile-only Weibo share wrapper URLs (no resolvable post ID)
  if (/^https?:\/\/mapp\.api\.weibo\.cn\//i.test(cleaned)) {
    return null;
  }
  // Rewrite legacy share.api.weibo.cn wrappers into canonical direct post URLs using weibo_id
  const shareWeiboId = cleaned.match(/share\.api\.weibo\.cn\/.*?(?:weibo_id=|,)(\d{12,20})/i);
  if (shareWeiboId?.[1]) {
    return `https://m.weibo.cn/detail/${shareWeiboId[1]}`;
  }
  // Canonicalize legacy www.weibo.com & http://weibo.com -> https://weibo.com
  cleaned = cleaned.replace(/^https?:\/\/(?:www\.)?weibo\.com\//i, "https://weibo.com/");
  // Upgrade http://m.weibo.cn/ -> https://m.weibo.cn/
  cleaned = cleaned.replace(/^http:\/\/m\.weibo\.cn\//i, "https://m.weibo.cn/");
  // Strip trailing slash and tracking query params from canonical Weibo post URLs
  const weiboPostMatch = cleaned.match(
    /^https:\/\/weibo\.com\/(\d{6,12})\/([A-Za-z0-9]+)(?:\/|\?.*)?$/i,
  );
  if (weiboPostMatch?.[1] && weiboPostMatch[2]) {
    return `https://weibo.com/${weiboPostMatch[1]}/${weiboPostMatch[2]}`;
  }
  return cleaned;
}

export function extractFirstUrl(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  for (const match of raw.matchAll(/https?:\/\/[^\s|}[\]<>"]+/gi)) {
    const normalized = normalizeSourceUrl(match[0]);
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

interface ParsedTRefEntry {
  url: string;
  title: string | null;
}

function extractTRefEntries(refRaw: string): ParsedTRefEntry[] {
  const results: ParsedTRefEntry[] = [];
  const trefs = extractBalancedTemplates(refRaw).filter((t) => t.name.toLowerCase() === "tref");
  for (const tpl of trefs) {
    const { named } = parseTemplateParams(tpl.inner);
    const rawUrl = named.get("url")?.trim();
    const refType = named.get("type")?.trim().toLowerCase() ?? "";
    let url = normalizeSourceUrl(rawUrl);
    // Resolve Liquipedia internal tournament source pages (e.g. `type=tournament source|url=Douyu_Gold_League/Mobile/Season_3`)
    if (
      !url &&
      rawUrl &&
      refType === "tournament source" &&
      !/^https?:\/\//i.test(rawUrl) &&
      !/\s/.test(rawUrl)
    ) {
      url = `https://liquipedia.net/pubgmobile/${rawUrl.replace(/^\/+/, "")}`;
    }
    if (!url) {
      continue;
    }
    const title = named.get("title")?.trim() || null;
    results.push({ url, title });
  }
  if (results.length === 0) {
    const fallbackUrl = extractFirstUrl(refRaw);
    if (fallbackUrl) {
      const titleMatch = refRaw.match(/\|\s*title\s*=\s*([^|}]+)/i);
      results.push({ url: fallbackUrl, title: titleMatch?.[1]?.trim() || null });
    }
  }
  return results;
}

export function classifyPersonRole(rawRole: string | undefined | null): PersonRole {
  const lower = (rawRole ?? "").trim().toLowerCase();
  if (lower.includes("coach") || lower.includes("teaching assistant")) {
    return "coach";
  }
  if (
    lower.includes("manager") ||
    lower.includes("director") ||
    lower.includes("supervisor") ||
    lower === "leader" ||
    lower.includes("team leader")
  ) {
    return "manager";
  }
  if (lower.includes("analyst")) {
    return "analyst";
  }
  return "player";
}

export function prettifyExternalTeamName(raw: string): string | null {
  const info = classifyNonCoreClub(raw);
  return info ? info.canonicalName : null;
}

function isYouthOrAcademyTeam(rawTeam: string, roleFrom: string | null): boolean {
  const info = classifyNonCoreClub(rawTeam);
  if (info?.tier === "pel_academy") {
    return true;
  }
  const combined = `${rawTeam} ${roleFrom ?? ""}`.toLowerCase();
  return /(youth|academy|trainee|青训|二队|agfox black)/i.test(combined);
}

function classifyTransferType(params: {
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  rawTeam1: string;
  rawTeam2: string;
  roleFrom: string | null;
  roleTo: string | null;
  personRole: PersonRole;
  refText: string;
}): TransferType {
  const roleFromLower = (params.roleFrom ?? "").toLowerCase();
  const roleToLower = (params.roleTo ?? "").toLowerCase();
  const refLower = params.refText.toLowerCase();
  const fromClubInfo = !params.fromFranchiseId ? classifyNonCoreClub(params.rawTeam1) : null;
  const toClubInfo = !params.toFranchiseId ? classifyNonCoreClub(params.rawTeam2) : null;

  // 1. Explicit retirement always wins
  if (roleToLower.includes("retired") || roleToLower.includes("retire")) {
    return "retire";
  }

  // 1b. Same-company regional branch dispatch / return (e.g. 福州 NV <-> 同公司海外分部 Nova Esports NA)
  if (params.fromFranchiseId === "nv" && toClubInfo?.canonicalName === "Nova Esports NA") {
    return "internal_dispatch";
  }
  if (params.toFranchiseId === "nv" && fromClubInfo?.canonicalName === "Nova Esports NA") {
    return "internal_return";
  }

  // 2. Loan direction: role1=Loan means returning from a loan; role2=Loan means going out on loan
  if (roleFromLower.includes("loan")) {
    return "loan_return";
  }
  if (roleToLower.includes("loan") || refLower.includes("租借")) {
    return "loan";
  }

  // 3. Coaching / management / analyst moves
  if (params.personRole !== "player") {
    return "staff";
  }

  // 4. Same-club roster status change (e.g. active -> inactive / bench, or inactive -> active)
  if (params.fromFranchiseId !== null && params.fromFranchiseId === params.toFranchiseId) {
    return "status_change";
  }

  // 5. Youth / academy promotion into PEL club
  if (
    params.fromFranchiseId === null &&
    params.toFranchiseId !== null &&
    (isYouthOrAcademyTeam(params.rawTeam1, params.roleFrom) || refLower.includes("青训"))
  ) {
    return "academy_promotion";
  }

  // 6. Draft entry
  if (refLower.includes("选秀") || refLower.includes("draft")) {
    return "draft";
  }

  // 7. PEL <-> PEL permanent transfer (including real PEL historical & temporary seat clubs like 西安SR, DRG, KBG, HHG, SMG, Wolves, VS!)
  if (params.fromFranchiseId !== null && params.toFranchiseId !== null) {
    return "permanent";
  }
  if (params.fromFranchiseId !== null && toClubInfo?.tier === "pel_seat") {
    return "permanent";
  }
  if (params.toFranchiseId !== null && fromClubInfo?.tier === "pel_seat") {
    return "permanent";
  }

  // 8. PEL -> non-PEL club vs PEL -> free agent release
  if (params.fromFranchiseId !== null && params.toFranchiseId === null) {
    return params.rawTeam2.trim().length > 0 ? "external_out" : "release";
  }

  // 9. Non-PEL club -> PEL vs empty team1 -> PEL (free_agent_in; refined to debut_join if earliest record)
  if (params.fromFranchiseId === null && params.toFranchiseId !== null) {
    return params.rawTeam1.trim().length > 0 ? "external_in" : "free_agent_in";
  }

  return "permanent";
}

function extractPlayerSlots(named: Map<string, string>): Array<{
  handle: string;
  slug: string;
  flag: string;
  roleOverride: string | null;
}> {
  const indices = new Set<string>();
  for (const key of named.keys()) {
    const nameMatch = key.match(/^name(\d*)$/);
    if (nameMatch) {
      indices.add(nameMatch[1] ?? "");
    }
  }

  const sortedIndices = [...indices].sort((a, b) => {
    const na = a === "" ? 1 : Number(a);
    const nb = b === "" ? 1 : Number(b);
    return na - nb;
  });

  const players: Array<{
    handle: string;
    slug: string;
    flag: string;
    roleOverride: string | null;
  }> = [];

  for (const suffix of sortedIndices) {
    const handle = stripInlineRefs(named.get(`name${suffix}`) ?? "").trim();
    if (handle.length === 0) {
      continue;
    }
    const rawLink = stripInlineRefs(named.get(`link${suffix}`) ?? "").trim();
    const slug = rawLink.length > 0 ? rawLink : handle;
    const flag = (named.get(`flag${suffix}`) ?? "").trim().toLowerCase();
    const roleOverride = named.get(`pos${suffix}`)?.trim() || null;
    players.push({ handle, slug, flag, roleOverride });
  }

  return players;
}

/**
 * Parses all `{{Transfer Row}}` templates from a Liquipedia monthly transfers page,
 * expanding multi-player rows and keeping only rows linked to whitelisted PEL franchises.
 */
export function parseTransferRows(
  wikitext: string,
  pageTitle: string,
  matchFranchise: FranchiseMatcher,
): ParseTransferRowsResult {
  const templates = extractBalancedTemplates(wikitext);
  const events: ParsedTransferEvent[] = [];
  const unmatchedTeams: string[] = [];
  let totalRowsScanned = 0;

  // Pre-scan first TRef URLs across rows on this monthly page to detect Liquipedia copy-paste duplicates
  // (e.g. 白小纯 accidentally given 利威尔's TJB URL in ref[0] while ref[1] has `#TEC白小纯断开连接#`).
  const firstRefUrlCounts = new Map<string, number>();
  const rowTemplates = templates.filter((t) => t.name.toLowerCase() === "transfer row");
  for (const tpl of rowTemplates) {
    const { named } = parseTemplateParams(tpl.inner);
    const refs = extractTRefEntries(named.get("ref") ?? "");
    const firstUrl = refs[0]?.url;
    if (firstUrl) {
      firstRefUrlCounts.set(firstUrl, (firstRefUrlCounts.get(firstUrl) ?? 0) + 1);
    }
  }

  for (const tpl of rowTemplates) {
    totalRowsScanned += 1;

    const { named } = parseTemplateParams(tpl.inner);
    const dateInfo = normalizeLiquipediaDate(named.get("date"));
    if (!dateInfo.normalizedDate) {
      continue;
    }

    let rawTeam1 = stripInlineRefs(named.get("team1") ?? "");
    let rawTeam2 = stripInlineRefs(named.get("team2") ?? "");
    const rawTeam1_2 = stripInlineRefs(named.get("team1_2") ?? "");
    const rawTeam2_2 = stripInlineRefs(named.get("team2_2") ?? "");
    const refRaw = named.get("ref") ?? "";
    const trefEntries = extractTRefEntries(refRaw);
    const sharedRole = named.get("role")?.trim() || null;
    let role1 = named.get("role1")?.trim() || sharedRole;
    let role2 = named.get("role2")?.trim() || sharedRole;
    const role1_2 = named.get("role1_2")?.trim() || null;
    const role2_2 = named.get("role2_2")?.trim() || null;

    // Liquipedia encodes loan returns using dual slots (`team1=parent|role1=Inactive|team1_2=loaned|role1_2=Loan|team2=parent`)
    // and sometimes swaps slot order (`team2=parent|role2=Inactive|team2_2=loaned|role2_2=Loan`) for loans out.
    // Promote the `Loan` slot so loan returns are never misclassified as `parent -> parent` status changes.
    if (
      rawTeam1_2.length > 0 &&
      (role1_2 ?? "").toLowerCase().includes("loan") &&
      !(role1 ?? "").toLowerCase().includes("loan")
    ) {
      rawTeam1 = rawTeam1_2;
      role1 = role1_2;
    }
    if (
      rawTeam2_2.length > 0 &&
      (role2_2 ?? "").toLowerCase().includes("loan") &&
      !(role2 ?? "").toLowerCase().includes("loan")
    ) {
      rawTeam2 = rawTeam2_2;
      role2 = role2_2;
    }

    const slots = extractPlayerSlots(named);
    if (slots.length === 0) {
      continue;
    }

    const firstSlot = slots[0];
    const baseCtx = {
      flag: firstSlot?.flag,
      playerName: firstSlot?.handle,
      refText: refRaw,
    };

    // Two-pass match so if one side clearly matches PEL, the other side inherits PEL context.
    let fromMatch = matchFranchise(rawTeam1, baseCtx);
    let toMatch = matchFranchise(rawTeam2, baseCtx);
    if (fromMatch && !toMatch && rawTeam2.length > 0) {
      toMatch = matchFranchise(rawTeam2, { ...baseCtx, otherSideMatchedPel: true });
    } else if (!fromMatch && toMatch && rawTeam1.length > 0) {
      fromMatch = matchFranchise(rawTeam1, { ...baseCtx, otherSideMatchedPel: true });
    }

    // Strict PEL filter: skip rows where neither team1 nor team2 is a PEL franchise
    if (!fromMatch && !toMatch) {
      continue;
    }

    if (!fromMatch && rawTeam1.length > 0) {
      unmatchedTeams.push(normalizeTeamKey(rawTeam1));
    }
    if (!toMatch && rawTeam2.length > 0) {
      unmatchedTeams.push(normalizeTeamKey(rawTeam2));
    }

    const seasonWindow = deriveSeasonAndWindow(dateInfo.normalizedDate);
    if (!seasonWindow) {
      continue;
    }
    const { seasonCode, windowType } = seasonWindow;

    for (const slot of slots) {
      const effectiveRoleTo = role2 ?? slot.roleOverride;
      const personRole =
        classifyPersonRole(effectiveRoleTo) !== "player"
          ? classifyPersonRole(effectiveRoleTo)
          : classifyPersonRole(role1);

      const transferType = classifyTransferType({
        fromFranchiseId: fromMatch?.id ?? null,
        toFranchiseId: toMatch?.id ?? null,
        rawTeam1,
        rawTeam2,
        roleFrom: role1,
        roleTo: effectiveRoleTo,
        personRole,
        refText: refRaw,
      });

      const fromExternalTeam = !fromMatch ? prettifyExternalTeamName(rawTeam1) : null;
      const toExternalTeam = !toMatch ? prettifyExternalTeamName(rawTeam2) : null;

      // Pick the best TRef for this player: if ref[0] is duplicated across separate rows on this page
      // and an alternate TRef is unique or explicitly names the player in its title, prefer that alternate!
      let chosenRef: ParsedTRefEntry | undefined = trefEntries[0];
      if (trefEntries.length > 1 && chosenRef) {
        const firstIsDuplicated = (firstRefUrlCounts.get(chosenRef.url) ?? 0) > 1;
        if (firstIsDuplicated) {
          const handleLower = slot.handle.toLowerCase();
          const playerSpecificAlt = trefEntries.slice(1).find((alt) => {
            const altUnique = (firstRefUrlCounts.get(alt.url) ?? 0) <= 1;
            const mentionsPlayer =
              handleLower.length >= 2 && (alt.title?.toLowerCase().includes(handleLower) ?? false);
            return mentionsPlayer || (altUnique && /weibo\.(com|cn)/i.test(alt.url));
          });
          if (playerSpecificAlt) {
            chosenRef = playerSpecificAlt;
          }
        }
      }

      const sourceUrl = chosenRef?.url ?? null;
      const refTitle = chosenRef?.title ?? null;
      let statusNote: string | null = null;
      if (transferType === "status_change") {
        if ((effectiveRoleTo ?? "").toLowerCase().includes("inactive")) {
          statusNote = "转为非活跃 / 替补状态";
        } else if ((role1 ?? "").toLowerCase().includes("inactive")) {
          statusNote = "结束非活跃状态，重返大名单";
        }
      }
      const notes =
        [refTitle, statusNote].filter((part): part is string => Boolean(part)).join(" · ") || null;

      events.push({
        playerHandle: slot.handle,
        liquipediaSlug: slot.slug,
        nationality: slot.flag || "cn",
        fromFranchiseId: fromMatch?.id ?? null,
        toFranchiseId: toMatch?.id ?? null,
        fromExternalTeam,
        toExternalTeam,
        rawTeam1,
        rawTeam2,
        transferDate: dateInfo.normalizedDate,
        rawDateText: dateInfo.rawDateText,
        datePrecision: dateInfo.precision,
        seasonCode,
        windowType,
        transferType,
        personRole,
        roleFrom: role1,
        roleTo: effectiveRoleTo,
        sourceUrl,
        sourcePage: pageTitle,
        notes,
      });
    }
  }

  return { events, unmatchedTeams, totalRowsScanned };
}

function cleanWikiMarkupToPlainText(wikitext: string): string {
  return stripInlineRefs(wikitext)
    .replace(/\{\{Abbr\/([A-Za-z]+)\}\}/gi, "$1")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[[^|\]]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mapAchievementToSeasonCode(
  name: string,
  date: string | null,
): OfficialPelSeasonCode | null {
  if (date) {
    const byDate = mapDateToOfficialPelSeason(date);
    if (byDate) {
      return byDate.code;
    }
  }
  const sMatch = name.match(/(2021)\s*S([1-4])/i);
  if (sMatch?.[1] && sMatch[2]) {
    return `2021-S${sMatch[2]}` as OfficialPelSeasonCode;
  }
  const splitMatch = name.match(
    /(Spring|Summer|Fall)\s*(202[2-6])|(202[2-6])\s*(Spring|Summer|Fall)/i,
  );
  if (splitMatch) {
    const year = splitMatch[2] ?? splitMatch[3];
    const splitRaw = (splitMatch[1] ?? splitMatch[4] ?? "").toLowerCase();
    if (year === "2024") {
      return splitRaw === "spring" ? "2024-Spring" : "2024-Fall";
    }
    if (year && (year === "2022" || year === "2023" || year === "2025" || year === "2026")) {
      return splitRaw === "spring"
        ? (`${year}-Spring` as OfficialPelSeasonCode)
        : (`${year}-Summer` as OfficialPelSeasonCode);
    }
  }
  return null;
}

function extractWikiLinks(text: string): Array<{ slug: string; handle: string }> {
  const links: Array<{ slug: string; handle: string }> = [];
  for (const match of text.matchAll(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g)) {
    const rawSlug = (match[1] ?? "").trim().replace(/_/g, " ");
    const display = (match[2] ?? rawSlug).trim();
    if (rawSlug.length === 0) {
      continue;
    }
    // Skip tournament/league/file links
    if (/^(Peacekeeper|PUBG|File:|Image:|Category:)/i.test(rawSlug)) {
      continue;
    }
    links.push({ slug: rawSlug, handle: display });
  }
  return links;
}

function parseTimelineFeesFromRow(params: {
  rawText: string;
  dateInfo: NormalizedDateResult;
  franchise: PelFranchiseConfig;
}): ParsedTimelineFeeTransfer[] {
  if (
    !params.dateInfo.normalizedDate ||
    (!params.rawText.includes("¥") && !params.rawText.includes("￥"))
  ) {
    return [];
  }

  const seasonWindow = deriveSeasonAndWindow(params.dateInfo.normalizedDate);
  if (!seasonWindow) {
    return [];
  }

  const results: ParsedTimelineFeeTransfer[] = [];
  const { seasonCode, windowType } = seasonWindow;
  const defaultUrl = extractFirstUrl(params.rawText);

  // Match clauses associating a [[Player]] wiki link with a ¥ transfer fee.
  // Supports multi-clause rows like:
  // `[[魏无羡]] join the team with transfer fee of ¥210,000 ... and [[Alan (Chinese Player)|Alan]] join ... ¥160,000`
  const feeRegex =
    /\[\[([^|\]]+)(?:\|([^\]]+))?\]\][^¥￥.\n]{0,160}?[¥￥]\s*([\d,]+)(?:[^<\n]{0,120}(<ref\b[^>]*>[\s\S]*?<\/ref>))?/gi;

  for (const match of params.rawText.matchAll(feeRegex)) {
    const rawSlug = (match[1] ?? "").trim().replace(/_/g, " ");
    const display = (match[2] ?? rawSlug).trim();
    const feeDigits = (match[3] ?? "").replace(/,/g, "");
    const feeCny = Number.parseInt(feeDigits, 10);

    if (
      rawSlug.length === 0 ||
      Number.isNaN(feeCny) ||
      feeCny <= 0 ||
      /^(Peacekeeper|PUBG|File:)/i.test(rawSlug)
    ) {
      continue;
    }

    // Skip non-joining clauses if explicitly describing a departure with a fee without joining
    const clause = match[0].toLowerCase();
    if (clause.includes("leaves the team") && !clause.includes("join")) {
      continue;
    }

    const clauseRefUrl = extractFirstUrl(match[4]) ?? defaultUrl;
    const isDraft =
      params.rawText.includes("选秀") || params.rawText.toLowerCase().includes("draft");

    results.push({
      playerHandle: display,
      liquipediaSlug: rawSlug,
      toFranchiseId: params.franchise.id,
      transferDate: params.dateInfo.normalizedDate,
      rawDateText: params.dateInfo.rawDateText,
      datePrecision: params.dateInfo.precision,
      seasonCode,
      windowType: isDraft ? "draft" : windowType,
      feeCny,
      sourceUrl: clauseRefUrl,
      sourcePage: `team_timeline:${params.franchise.liquipediaPage}`,
      notes: cleanWikiMarkupToPlainText(params.rawText),
    });
  }

  return results;
}

/**
 * Parses a Liquipedia PEL team page for:
 * 1. `{{Infobox team}}` founded date and PEL championships
 * 2. `{{TimelineSquadAuto}}` transfer fee records and RAG timeline corpus docs
 * 3. `{{ActiveSquadAuto}}` / `{{FormerSquadAuto}}` / `{{InactiveSquadAuto}}` squad members
 */
export function parseTeamPage(
  wikitext: string,
  franchise: PelFranchiseConfig,
): ParsedTeamPageResult {
  const templates = extractBalancedTemplates(wikitext);

  let foundedDate: string | null = null;
  const championships: ParsedChampionship[] = [];
  const timelineFeeTransfers: ParsedTimelineFeeTransfer[] = [];
  const timelineDocs: ParsedTimelineDoc[] = [];
  const squadMembers: ParsedSquadMember[] = [];
  const organizationMembers: ParsedOrganizationMember[] = [];

  // 1. Parse Infobox team
  const infobox = templates.find((t) => t.name.toLowerCase() === "infobox team");
  if (infobox) {
    const { named } = parseTemplateParams(infobox.inner);
    const createdInfo = normalizeLiquipediaDate(named.get("created"));
    foundedDate = createdInfo.normalizedDate;

    const achievementsRaw = named.get("achievements") ?? "";
    const achievementTemplates = extractBalancedTemplates(achievementsRaw);
    for (const ach of achievementTemplates) {
      if (!ach.name.toLowerCase().includes("leagueiconsmall/peacekeeper elite league")) {
        continue;
      }
      const achParams = parseTemplateParams(ach.inner);
      const title = achParams.named.get("name")?.trim() ?? "PEL Champion";
      const dateInfo = normalizeLiquipediaDate(achParams.named.get("date"));
      const seasonCode = mapAchievementToSeasonCode(title, dateInfo.normalizedDate);
      if (seasonCode) {
        championships.push({
          seasonCode,
          championshipTitle: title,
          date: dateInfo.normalizedDate,
        });
      }
    }
  }

  // 2. Parse TimelineSquadAuto
  const timelineContainer = templates.find((t) => t.name.toLowerCase() === "timelinesquadauto");
  if (timelineContainer) {
    const rowTemplates = extractBalancedTemplates(timelineContainer.inner).filter(
      (t) => t.name.toLowerCase() === "squadautorow",
    );

    let rowIndex = 0;
    for (const row of rowTemplates) {
      rowIndex += 1;
      const { named } = parseTemplateParams(row.inner);
      const dateInfo = normalizeLiquipediaDate(named.get("date"));
      const rawText = named.get("text") ?? "";
      if (rawText.trim().length === 0) {
        continue;
      }

      const feeEntries = parseTimelineFeesFromRow({
        rawText,
        dateInfo,
        franchise,
      });
      timelineFeeTransfers.push(...feeEntries);

      const plainText = cleanWikiMarkupToPlainText(rawText);
      if (plainText.length < 8) {
        continue;
      }

      const seasonCode = dateInfo.normalizedDate
        ? (deriveSeasonAndWindow(dateInfo.normalizedDate)?.seasonCode ?? null)
        : null;
      const mentionedSlugs = extractWikiLinks(rawText).map((l) => l.slug);

      timelineDocs.push({
        sourceKey: `timeline:${franchise.id}:${dateInfo.normalizedDate ?? "undated"}:${rowIndex}`,
        title:
          `${franchise.canonicalNameZh} (${franchise.canonicalCode}) 时间线 ${dateInfo.normalizedDate ?? dateInfo.rawDateText}`.trim(),
        publishedAt: dateInfo.normalizedDate,
        seasonCode,
        content: `[${franchise.canonicalNameZh}/${franchise.canonicalNameEn}] ${dateInfo.normalizedDate ?? dateInfo.rawDateText}: ${plainText}`,
        sourceUrl: extractFirstUrl(rawText),
        mentionedSlugs,
      });
    }
  }

  // 3. Parse Active / Former / Inactive squad tables
  const squadSectionMap: Array<{
    templateName: string;
    section: "active" | "former" | "inactive";
  }> = [
    { templateName: "activesquadauto", section: "active" },
    { templateName: "formersquadauto", section: "former" },
    { templateName: "inactivesquadauto", section: "inactive" },
  ];

  for (const { templateName, section } of squadSectionMap) {
    const containers = templates.filter((t) => t.name.toLowerCase() === templateName);
    for (const container of containers) {
      const rows = extractBalancedTemplates(container.inner).filter(
        (t) => t.name.toLowerCase() === "squadautorow",
      );
      for (const row of rows) {
        const { named } = parseTemplateParams(row.inner);
        const handle = stripInlineRefs(named.get("id") ?? "").trim();
        if (handle.length === 0) {
          continue;
        }
        const link = stripInlineRefs(named.get("link") ?? "").trim();
        const liquipediaSlug = link.length > 0 ? link : handle;
        const { realNamePinyin, realNameZh } = splitRealName(named.get("name"));
        const joinedInfo = normalizeLiquipediaDate(named.get("joindate"));
        const leftInfo = normalizeLiquipediaDate(named.get("leavedate"));
        const role = classifyPersonRole(named.get("role") ?? named.get("position"));

        squadMembers.push({
          handle,
          liquipediaSlug,
          realNamePinyin,
          realNameZh,
          role,
          squadSection: section,
          joinedDate: joinedInfo.normalizedDate,
          joinedPrecision: joinedInfo.precision,
          joinedRaw: joinedInfo.rawDateText,
          leftDate: leftInfo.normalizedDate,
          leftPrecision: leftInfo.precision,
          leftRaw: leftInfo.rawDateText,
        });
      }
    }
  }

  // 4. Parse Active / Former Organization (staff) tables strictly for metadata enrichment
  const orgSectionMap: Array<{
    templateName: string;
    section: "active" | "former";
  }> = [
    { templateName: "activeorganizationauto", section: "active" },
    { templateName: "formerorganizationauto", section: "former" },
  ];

  for (const { templateName, section } of orgSectionMap) {
    const containers = templates.filter((t) => t.name.toLowerCase() === templateName);
    for (const container of containers) {
      const rows = extractBalancedTemplates(container.inner).filter(
        (t) => t.name.toLowerCase() === "squadautorow",
      );
      for (const row of rows) {
        const { named } = parseTemplateParams(row.inner);
        const handle = stripInlineRefs(named.get("id") ?? "").trim();
        if (handle.length === 0) {
          continue;
        }
        const link = stripInlineRefs(named.get("link") ?? "").trim();
        const liquipediaSlug = link.length > 0 ? link : handle;
        const { realNamePinyin, realNameZh } = splitRealName(named.get("name"));
        const joinedInfo = normalizeLiquipediaDate(named.get("joindate"));
        const rawRole = named.get("role") ?? named.get("position");
        const parsedRole = classifyPersonRole(rawRole);
        const role: PersonRole = parsedRole === "player" ? "coach" : parsedRole;

        organizationMembers.push({
          handle,
          liquipediaSlug,
          realNamePinyin,
          realNameZh,
          role,
          section,
          joinedDate: joinedInfo.normalizedDate,
        });
      }
    }
  }

  return {
    foundedDate,
    championships,
    timelineFeeTransfers,
    timelineDocs,
    squadMembers,
    organizationMembers,
  };
}

/**
 * Attempts to supplement official CNY transfer fees mentioned on a player's own Liquipedia page
 * (e.g. lines or `{{SquadAutoRow}}` entries referencing a PEL club and a `¥...` fee amount).
 */
export function parsePlayerPageFees(params: {
  wikitext: string;
  playerSlug: string;
  playerHandle: string;
  matchFranchise: FranchiseMatcher;
}): ParsedTimelineFeeTransfer[] {
  const { wikitext, playerSlug, playerHandle, matchFranchise } = params;
  if (!wikitext.includes("¥") && !wikitext.includes("￥")) {
    return [];
  }

  const results: ParsedTimelineFeeTransfer[] = [];
  const seenKeys = new Set<string>();

  const tryExtractFromLine = (dateRaw: string | null, rawText: string): void => {
    if (!rawText.includes("¥") && !rawText.includes("￥")) {
      return;
    }
    const dateInfo = normalizeLiquipediaDate(dateRaw);
    if (!dateInfo.normalizedDate) {
      return;
    }
    const seasonWindow = deriveSeasonAndWindow(dateInfo.normalizedDate);
    if (!seasonWindow) {
      return;
    }

    const feeMatch = rawText.match(/[¥￥]\s*([\d,]+)/);
    if (!feeMatch?.[1]) {
      return;
    }
    const feeCny = Number.parseInt(feeMatch[1].replace(/,/g, ""), 10);
    if (Number.isNaN(feeCny) || feeCny < 10_000) {
      return;
    }

    // Identify target PEL franchise from wiki links or {{Team/...}} templates in the sentence
    let matchedClub: PelFranchiseConfig | null = null;
    for (const link of extractWikiLinks(rawText)) {
      const club = matchFranchise(link.slug) ?? matchFranchise(link.handle);
      if (club) {
        matchedClub = club;
        break;
      }
    }
    if (!matchedClub) {
      for (const tmplMatch of rawText.matchAll(/\{\{Team(?:Short|Part|2)?\/([^|}]+)/gi)) {
        const club = matchFranchise(tmplMatch[1] ?? "");
        if (club) {
          matchedClub = club;
          break;
        }
      }
    }
    if (!matchedClub) {
      return;
    }

    const dedupKey = `${dateInfo.normalizedDate}::${matchedClub.id}::${feeCny}`;
    if (seenKeys.has(dedupKey)) {
      return;
    }
    seenKeys.add(dedupKey);

    const isDraft = rawText.includes("选秀") || rawText.toLowerCase().includes("draft");
    results.push({
      playerHandle,
      liquipediaSlug: playerSlug,
      toFranchiseId: matchedClub.id,
      transferDate: dateInfo.normalizedDate,
      rawDateText: dateInfo.rawDateText,
      datePrecision: dateInfo.precision,
      seasonCode: seasonWindow.seasonCode,
      windowType: isDraft ? "draft" : seasonWindow.windowType,
      feeCny,
      sourceUrl: extractFirstUrl(rawText),
      sourcePage: `player_page:${playerSlug}`,
      notes: cleanWikiMarkupToPlainText(rawText),
    });
  };

  // 1. Inspect SquadAutoRow templates on player page
  const templates = extractBalancedTemplates(wikitext);
  for (const tpl of templates) {
    if (tpl.name.toLowerCase() === "squadautorow") {
      const { named } = parseTemplateParams(tpl.inner);
      tryExtractFromLine(named.get("date") ?? null, named.get("text") ?? "");
    }
  }

  // 2. Inspect plain bullet/prose lines containing an ISO date + ¥ fee
  for (const line of wikitext.split(/\r?\n/)) {
    if (!line.includes("¥") && !line.includes("￥")) {
      continue;
    }
    if (/squadautorow/i.test(line)) {
      continue;
    }
    const isoMatch = line.match(/(\d{4}-\d{1,2}-\d{1,2})/);
    if (isoMatch?.[1]) {
      tryExtractFromLine(isoMatch[1], line);
    }
  }

  return results;
}

/**
 * Extracts structured player identity metadata from a Liquipedia player page's `{{Infobox player}}`:
 * canonical ID, Chinese `localid`, historical/alternate `ids`, Chinese real name, and romanized Pinyin.
 */
export function parsePlayerInfobox(
  wikitext: string,
  canonicalTitle: string,
): ParsedPlayerInfobox | null {
  if (!wikitext || wikitext.length === 0) {
    return null;
  }
  const templates = extractBalancedTemplates(wikitext);
  const infobox = templates.find((t) => t.name.toLowerCase() === "infobox player");
  if (!infobox) {
    return null;
  }

  const { named } = parseTemplateParams(infobox.inner);
  const cleanField = (val: string | undefined): string | null => {
    if (!val) return null;
    const cleaned = cleanWikiMarkupToPlainText(val).trim();
    return cleaned.length > 0 ? cleaned : null;
  };

  const id = cleanField(named.get("id"));
  const localId = cleanField(named.get("localid"));
  const rawIds = cleanField(named.get("ids"));
  const alternateIds = rawIds
    ? rawIds
        .split(/[,/、;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 40)
    : [];

  const rawName = cleanField(named.get("name"));
  const rawRomanized = cleanField(named.get("romanized_name"));
  const splitName = splitRealName(rawName);
  const realNameZh = splitName.realNameZh;
  const realNamePinyin = rawRomanized ?? splitName.realNamePinyin;
  const country = cleanField(named.get("country"));
  const rawStatus = (cleanField(named.get("status")) ?? "").toLowerCase();
  const wikiStatus: "active" | "inactive" | "retired" | null =
    rawStatus.includes("retir") || rawStatus.includes("passed")
      ? "retired"
      : rawStatus.includes("inactive") || rawStatus.includes("banned")
        ? "inactive"
        : rawStatus.includes("active")
          ? "active"
          : null;

  return {
    canonicalTitle: canonicalTitle.trim(),
    id,
    localId,
    alternateIds,
    realNameZh,
    realNamePinyin,
    country,
    wikiStatus,
  };
}

const PLACEHOLDER_PERSON_NAMES = new Set([
  "领队",
  "教练",
  "经理",
  "主教练",
  "tbd",
  "unknown",
  "none",
]);

/**
 * Parses official per-season registered team rosters from Liquipedia PEL tournament pages.
 * Supports both legacy `{{TeamCard}}` (2021-S1 .. 2025-Summer) and modern
 * `{{TeamParticipants}} / {{Opponent}} / {{Persons}} / {{Person}}` (2026-Spring, 2026-Summer).
 */
export function parseTournamentPageRosters(
  wikitext: string,
  seasonCode: OfficialPelSeasonCode,
  matchFranchise: FranchiseMatcher,
): ParsedTournamentRosterEntry[] {
  if (!wikitext || wikitext.length === 0) {
    return [];
  }

  const partIdx = wikitext.search(/==\s*Participants\s*==/i);
  const section = partIdx >= 0 ? wikitext.slice(partIdx) : wikitext;
  const entries: ParsedTournamentRosterEntry[] = [];
  const seen = new Set<string>();

  const pushEntry = (entry: ParsedTournamentRosterEntry): void => {
    const handle = stripInlineRefs(entry.handle).trim();
    const slug = stripInlineRefs(entry.liquipediaSlug).trim() || handle;
    if (
      handle.length === 0 ||
      slug.length === 0 ||
      PLACEHOLDER_PERSON_NAMES.has(handle.toLowerCase())
    ) {
      return;
    }
    const dedupKey = `${entry.franchiseId}::${entry.seasonCode}::${slug.toLowerCase()}`;
    if (seen.has(dedupKey)) {
      return;
    }
    seen.add(dedupKey);
    entries.push({
      ...entry,
      handle,
      liquipediaSlug: slug,
      nationality: entry.nationality || "cn",
    });
  };

  if (/\{\{\s*TeamParticipants\b/i.test(section)) {
    // 2026+ format: {{TeamParticipants | {{Opponent|<team> | players={{Persons | {{Person|<name>|...}} }} }} }}
    const outerTemplates = extractBalancedTemplates(section);
    const participantsTpls = outerTemplates.filter(
      (t) => t.name.toLowerCase() === "teamparticipants",
    );
    for (const pt of participantsTpls) {
      const opponentTpls = extractBalancedTemplates(pt.inner).filter(
        (t) => t.name.toLowerCase() === "opponent",
      );
      for (const opp of opponentTpls) {
        const { named: oppNamed, positional: oppPos } = parseTemplateParams(opp.inner);
        const rawTeam = stripInlineRefs(oppPos[0] ?? oppNamed.get("team") ?? "").trim();
        const playersRaw = oppNamed.get("players") ?? "";
        if (rawTeam.length === 0 || playersRaw.length === 0) {
          continue;
        }
        const franchise = matchFranchise(rawTeam, { otherSideMatchedPel: true });
        if (!franchise) {
          continue;
        }
        const personsContainers = extractBalancedTemplates(playersRaw).filter(
          (t) => t.name.toLowerCase() === "persons",
        );
        const searchArea =
          personsContainers.length > 0
            ? personsContainers.map((c) => c.inner).join("\n")
            : playersRaw;
        const personTpls = extractBalancedTemplates(searchArea).filter(
          (t) => t.name.toLowerCase() === "person",
        );
        for (const pTpl of personTpls) {
          const { named: pNamed, positional: pPos } = parseTemplateParams(pTpl.inner);
          const handle = stripInlineRefs(pPos[0] ?? pNamed.get("name") ?? "").trim();
          if (handle.length === 0) {
            continue;
          }
          const rawLink = stripInlineRefs(pNamed.get("link") ?? "").trim();
          const flag = (pNamed.get("flag") ?? "").trim().toLowerCase();
          const pType = (pNamed.get("type") ?? "").trim().toLowerCase();
          const pRoleRaw = (pNamed.get("role") ?? "").trim();
          let role: PersonRole = "player";
          if (pType === "staff" || pRoleRaw.length > 0) {
            const classified = classifyPersonRole(pRoleRaw);
            role =
              classified !== "player"
                ? classified
                : /leader|manager/i.test(pRoleRaw)
                  ? "manager"
                  : pType === "staff"
                    ? "coach"
                    : "player";
          }
          pushEntry({
            franchiseId: franchise.id,
            seasonCode,
            handle,
            liquipediaSlug: rawLink.length > 0 ? rawLink : handle,
            nationality: flag || "cn",
            role,
          });
        }
      }
    }
    return entries;
  }

  // 2021-S1 .. 2025-Summer format: {{TeamCard|team=...|link=...|p1=...|p1link=...|c=...}}
  const teamCards = extractBalancedTemplates(section).filter(
    (t) => t.name.toLowerCase() === "teamcard",
  );
  for (const card of teamCards) {
    const { named } = parseTemplateParams(card.inner);
    const rawTeam = stripInlineRefs(named.get("team") ?? "").trim();
    const rawLink = stripInlineRefs(named.get("link") ?? "").trim();
    if (rawTeam.length === 0) {
      continue;
    }
    const franchise =
      matchFranchise(rawTeam, { otherSideMatchedPel: true }) ??
      (rawLink.length > 0 ? matchFranchise(rawLink, { otherSideMatchedPel: true }) : null);
    if (!franchise) {
      continue;
    }

    // Main active players: p1..p15 (skip t2p* youth training blocks)
    for (let idx = 1; idx <= 15; idx += 1) {
      const handle = stripInlineRefs(named.get(`p${idx}`) ?? "").trim();
      if (handle.length === 0) {
        continue;
      }
      const link = stripInlineRefs(named.get(`p${idx}link`) ?? "").trim();
      const flag = (named.get(`p${idx}flag`) ?? "").trim().toLowerCase();
      pushEntry({
        franchiseId: franchise.id,
        seasonCode,
        handle,
        liquipediaSlug: link.length > 0 ? link : handle,
        nationality: flag || "cn",
        role: "player",
      });
    }

    // Coaches: c, c1..c5
    const coachKeys = ["c", "c1", "c2", "c3", "c4", "c5"];
    for (const cKey of coachKeys) {
      const handle = stripInlineRefs(named.get(cKey) ?? "").trim();
      if (handle.length === 0) {
        continue;
      }
      const link = stripInlineRefs(named.get(`${cKey}link`) ?? "").trim();
      const flag = (named.get(`${cKey}flag`) ?? "").trim().toLowerCase();
      pushEntry({
        franchiseId: franchise.id,
        seasonCode,
        handle,
        liquipediaSlug: link.length > 0 ? link : handle,
        nationality: flag || "cn",
        role: "coach",
      });
    }
  }

  return entries;
}
