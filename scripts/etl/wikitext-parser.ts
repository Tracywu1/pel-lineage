import type { DatePrecision, PersonRole, TransferType, WindowType } from "@pel/shared";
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
  seasonCode: string;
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
  leftDate: string | null;
}

export interface ParsedTeamPageResult {
  foundedDate: string | null;
  championships: ParsedChampionship[];
  timelineFeeTransfers: ParsedTimelineFeeTransfer[];
  timelineDocs: ParsedTimelineDoc[];
  squadMembers: ParsedSquadMember[];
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
 * Derives PEL `seasonCode` and `windowType` from a normalized ISO date (`YYYY-MM-DD`).
 */
export function deriveSeasonAndWindow(isoDate: string): SeasonWindowInfo {
  const year = Number(isoDate.slice(0, 4));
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
    windowType = "mid_season";
  }

  if (year <= 2020) {
    const s = month <= 5 ? "S1" : month <= 8 ? "S2" : "S3";
    return { seasonCode: `${year}-${s}`, windowType };
  }
  if (year === 2021) {
    const s = month <= 3 ? "S1" : month <= 6 ? "S2" : month <= 9 ? "S3" : "S4";
    return { seasonCode: `2021-${s}`, windowType };
  }
  if (year === 2022 || year === 2023) {
    const split = month <= 4 ? "Spring" : month <= 11 ? "Summer" : "Spring";
    const targetYear = month === 12 ? year + 1 : year;
    return { seasonCode: `${targetYear}-${split}`, windowType };
  }
  if (year === 2024) {
    if (month <= 4) {
      return { seasonCode: "2024-Spring", windowType };
    }
    if (month <= 8) {
      return { seasonCode: "2024-Summer", windowType };
    }
    if (month <= 11) {
      return { seasonCode: "2024-Fall", windowType };
    }
    return { seasonCode: "2025-Spring", windowType };
  }

  // 2025+ PEL splits: Jan–Apr Spring, May–Jun Summer window, Jul–Nov Fall, Dec next year's Spring
  if (month === 12) {
    return { seasonCode: `${year + 1}-Spring`, windowType };
  }
  if (month <= 4) {
    return { seasonCode: `${year}-Spring`, windowType };
  }
  if (month <= 6) {
    return { seasonCode: `${year}-Summer`, windowType };
  }
  return { seasonCode: `${year}-Fall`, windowType };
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

export function extractFirstUrl(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const urlMatch = raw.match(/https?:\/\/[^\s|}[\]<>"]+/i);
  return urlMatch?.[0] ?? null;
}

export function classifyPersonRole(rawRole: string | undefined | null): PersonRole {
  const lower = (rawRole ?? "").trim().toLowerCase();
  if (lower.includes("coach")) {
    return "coach";
  }
  if (lower.includes("manager")) {
    return "manager";
  }
  if (lower.includes("analyst")) {
    return "analyst";
  }
  return "player";
}

function classifyTransferType(params: {
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  roleFrom: string | null;
  roleTo: string | null;
  personRole: PersonRole;
  refText: string;
}): TransferType {
  const roleFromLower = (params.roleFrom ?? "").toLowerCase();
  const roleToLower = (params.roleTo ?? "").toLowerCase();
  const combinedRoles = `${roleFromLower} ${roleToLower}`;
  const refLower = params.refText.toLowerCase();

  if (roleToLower.includes("retired") || roleToLower.includes("retire")) {
    return "retire";
  }
  if (combinedRoles.includes("loan") || refLower.includes("loan") || refLower.includes("租借")) {
    return "loan";
  }
  if (
    combinedRoles.includes("academy") ||
    combinedRoles.includes("youth") ||
    refLower.includes("青训")
  ) {
    return "academy_promotion";
  }
  if (refLower.includes("选秀") || refLower.includes("draft")) {
    return "draft";
  }
  if (params.personRole !== "player") {
    return "staff";
  }
  if (
    params.fromFranchiseId !== null &&
    params.fromFranchiseId === params.toFranchiseId &&
    (roleFromLower.includes("inactive") ||
      roleToLower.includes("inactive") ||
      roleFromLower !== roleToLower)
  ) {
    return "status_change";
  }
  if (params.fromFranchiseId !== null && params.toFranchiseId === null) {
    return "release";
  }
  if (params.fromFranchiseId === null && params.toFranchiseId !== null) {
    return "free_agent_in";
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

  for (const tpl of templates) {
    if (tpl.name.toLowerCase() !== "transfer row") {
      continue;
    }
    totalRowsScanned += 1;

    const { named } = parseTemplateParams(tpl.inner);
    const dateInfo = normalizeLiquipediaDate(named.get("date"));
    if (!dateInfo.normalizedDate) {
      continue;
    }

    const rawTeam1 = stripInlineRefs(named.get("team1") ?? "");
    const rawTeam2 = stripInlineRefs(named.get("team2") ?? "");
    const refRaw = named.get("ref") ?? "";
    const sourceUrl = extractFirstUrl(refRaw);
    const sharedRole = named.get("role")?.trim() || null;
    const role1 = named.get("role1")?.trim() || sharedRole;
    const role2 = named.get("role2")?.trim() || sharedRole;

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

    const { seasonCode, windowType } = deriveSeasonAndWindow(dateInfo.normalizedDate);

    for (const slot of slots) {
      const effectiveRoleTo = role2 ?? slot.roleOverride;
      const personRole =
        classifyPersonRole(effectiveRoleTo) !== "player"
          ? classifyPersonRole(effectiveRoleTo)
          : classifyPersonRole(role1);

      const transferType = classifyTransferType({
        fromFranchiseId: fromMatch?.id ?? null,
        toFranchiseId: toMatch?.id ?? null,
        roleFrom: role1,
        roleTo: effectiveRoleTo,
        personRole,
        refText: refRaw,
      });

      const titleMatch = refRaw.match(/\|\s*title\s*=\s*([^|}]+)/i);
      const notes = titleMatch?.[1]?.trim() || null;

      events.push({
        playerHandle: slot.handle,
        liquipediaSlug: slot.slug,
        nationality: slot.flag || "cn",
        fromFranchiseId: fromMatch?.id ?? null,
        toFranchiseId: toMatch?.id ?? null,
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

function mapAchievementToSeasonCode(name: string, date: string | null): string {
  const sMatch = name.match(/(\d{4})\s*S(\d)/i);
  if (sMatch?.[1] && sMatch[2]) {
    return `${sMatch[1]}-S${sMatch[2]}`;
  }
  const splitMatch = name.match(
    /(Spring|Summer|Fall|Winter)\s*(\d{4})|(\d{4})\s*(Spring|Summer|Fall|Winter)/i,
  );
  if (splitMatch) {
    const year = splitMatch[2] ?? splitMatch[3];
    const splitRaw = splitMatch[1] ?? splitMatch[4];
    if (year && splitRaw) {
      const split = `${splitRaw.charAt(0).toUpperCase()}${splitRaw.slice(1).toLowerCase()}`;
      return `${year}-${split}`;
    }
  }
  const yearOnly = name.match(/\b(\d{4})\b/);
  if (yearOnly?.[1]) {
    return `${yearOnly[1]}-S1`;
  }
  if (date) {
    return deriveSeasonAndWindow(date).seasonCode;
  }
  return "2020-S1";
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
  if (!params.dateInfo.normalizedDate || !params.rawText.includes("¥")) {
    return [];
  }

  const results: ParsedTimelineFeeTransfer[] = [];
  const { seasonCode, windowType } = deriveSeasonAndWindow(params.dateInfo.normalizedDate);
  const defaultUrl = extractFirstUrl(params.rawText);

  // Match clauses associating a [[Player]] wiki link with a ¥ transfer fee.
  // Supports multi-clause rows like:
  // `[[魏无羡]] join the team with transfer fee of ¥210,000 ... and [[Alan (Chinese Player)|Alan]] join ... ¥160,000`
  const feeRegex =
    /\[\[([^|\]]+)(?:\|([^\]]+))?\]\][^¥.\n]{0,160}?¥\s*([\d,]+)(?:[^<\n]{0,120}(<ref\b[^>]*>[\s\S]*?<\/ref>))?/gi;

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
      championships.push({
        seasonCode,
        championshipTitle: title,
        date: dateInfo.normalizedDate,
      });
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
        ? deriveSeasonAndWindow(dateInfo.normalizedDate).seasonCode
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
        const joinedDate = normalizeLiquipediaDate(named.get("joindate")).normalizedDate;
        const leftDate = normalizeLiquipediaDate(named.get("leavedate")).normalizedDate;
        const role = classifyPersonRole(named.get("role") ?? named.get("position"));

        squadMembers.push({
          handle,
          liquipediaSlug,
          realNamePinyin,
          realNameZh,
          role,
          squadSection: section,
          joinedDate,
          leftDate,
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
  };
}
