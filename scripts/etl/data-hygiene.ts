import { createHash } from "node:crypto";
import {
  type DatePrecision,
  expandDateRangeToOfficialPelSeasons,
  isOfficialPelSeasonCode,
  LATEST_OFFICIAL_PEL_SEASON_END,
  mapDateToOfficialPelSeason,
  OFFICIAL_PEL_SEASONS,
  type OfficialPelSeasonCode,
  type PersonRole,
  type PlayerAliasType,
  type PlayerStatus,
} from "@pel/shared";
import type { ParsedPlayerInfobox, ParsedSquadMember } from "./wikitext-parser.js";

const CJK_CHAR_REGEX = /[\u4e00-\u9fff]/;

const NATIONALITY_NAME_TO_ISO: Readonly<Record<string, string>> = {
  china: "cn",
  prc: "cn",
  "hong kong": "hk",
  taiwan: "tw",
  "chinese taipei": "tw",
  macau: "mo",
  macao: "mo",
  mongolia: "mn",
  malaysia: "my",
  thailand: "th",
  turkey: "tr",
  turkiye: "tr",
  türkiye: "tr",
  "saudi arabia": "sa",
  "south korea": "kr",
  korea: "kr",
  japan: "jp",
  singapore: "sg",
  vietnam: "vn",
  indonesia: "id",
  philippines: "ph",
  india: "in",
  pakistan: "pk",
  bangladesh: "bd",
  nepal: "np",
  "united states": "us",
  usa: "us",
  canada: "ca",
  brazil: "br",
  russia: "ru",
  ukraine: "ua",
  egypt: "eg",
  morocco: "ma",
  iraq: "iq",
  palestine: "ps",
  algeria: "dz",
  slovenia: "si",
  cambodia: "kh",
};

const GREATER_CHINA_CODES = new Set(["cn", "hk", "tw", "mo"]);

/**
 * Normalizes messy Liquipedia country/flag strings (e.g. `Mongolia`, `Saudi Arabia`, `CN`)
 * into lowercase 2-letter ISO 3166-1 alpha-2 codes (`mn`, `sa`, `cn`).
 */
export function normalizeNationality(raw: string | null | undefined, fallback = "cn"): string {
  const cleaned = (raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (cleaned.length === 0) {
    return fallback;
  }
  const mapped = NATIONALITY_NAME_TO_ISO[cleaned];
  if (mapped) {
    return mapped;
  }
  if (/^[a-z]{2}$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

export function areNationalitiesCompatible(natA: string, natB: string): boolean {
  const a = normalizeNationality(natA, "");
  const b = normalizeNationality(natB, "");
  if (a.length === 0 || b.length === 0) {
    return true;
  }
  if (a === b) {
    return true;
  }
  return GREATER_CHINA_CODES.has(a) && GREATER_CHINA_CODES.has(b);
}

export interface PlayerRecord {
  id: string;
  liquipediaSlug: string;
  currentHandle: string;
  realNameZh: string | null;
  realNamePinyin: string | null;
  nationality: string;
  primaryRole: PersonRole;
  status: PlayerStatus;
  wikiStatus: "active" | "inactive" | "retired" | null;
  currentFranchiseId: string | null;
  latestEventDate: string;
  aliases: Map<string, { alias: string; aliasType: PlayerAliasType }>;
}

export interface UpsertPlayerInput {
  liquipediaSlug: string;
  handle: string;
  nationality?: string;
  realNameZh?: string | null;
  realNamePinyin?: string | null;
  role?: PersonRole;
  status?: PlayerStatus;
  franchiseId?: string | null;
  eventDate?: string | null;
  preferAuthoritativeStatus?: boolean;
}

export interface RosterTransferInput {
  playerId: string;
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  transferDate: string;
  rawDateText: string;
  datePrecision: DatePrecision;
  seasonCode: string;
  transferType: string;
}

export interface TournamentRosterInput {
  franchiseId: string;
  playerId: string;
  seasonCode: OfficialPelSeasonCode;
  role: PersonRole;
}

export interface BoundedSeasonRosterRow {
  franchiseId: string;
  playerId: string;
  seasonCode: OfficialPelSeasonCode;
  role: PersonRole;
  joinedDate: string | null;
  leftDate: string | null;
}

/**
 * Stable case- and whitespace-insensitive merge key for player handles and Liquipedia slugs.
 * Treats `_` and whitespace uniformly so `paraboy`, `Paraboy`, ` Paraboy ` all collapse to `paraboy`.
 */
export function normalizePlayerKey(raw: string): string {
  return raw.trim().replace(/_/g, " ").toLowerCase().replace(/\s+/g, "");
}

function scoreDisplayCasing(value: string): number {
  let score = 0;
  let upperCount = 0;
  let asciiLetterCount = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      upperCount += 1;
      asciiLetterCount += 1;
    } else if (code >= 97 && code <= 122) {
      asciiLetterCount += 1;
    }
  }
  if (asciiLetterCount > 0) {
    // Strongly prefer capitalized / camelCase handles (e.g. Paraboy, FlowerC, SuKi) over all-lowercase
    if (upperCount > 0) {
      score += 10 + Math.min(8, upperCount * 2);
      const firstCode = value.charCodeAt(0);
      if (firstCode >= 65 && firstCode <= 90) {
        score += 4;
      }
      // Slight preference for mixed-case over ALL CAPS unless short acronym (<=3 chars)
      if (upperCount === asciiLetterCount && asciiLetterCount > 4) {
        score -= 3;
      }
    }
  }
  // Prefer cleaner values without underscores
  if (!value.includes("_")) {
    score += 2;
  }
  return score;
}

/**
 * Chooses the canonical display casing between two spellings of the same handle/slug
 * (e.g. `paraboy` vs `Paraboy` -> `Paraboy`, `flowerc` vs `FlowerC` -> `FlowerC`).
 */
export function preferCanonicalDisplayCasing(current: string, candidate: string): string {
  const cleanCurrent = current.trim();
  const cleanCandidate = candidate.trim();
  if (cleanCurrent.length === 0) {
    return cleanCandidate;
  }
  if (cleanCandidate.length === 0) {
    return cleanCurrent;
  }
  if (normalizePlayerKey(cleanCurrent) !== normalizePlayerKey(cleanCandidate)) {
    return cleanCurrent;
  }
  return scoreDisplayCasing(cleanCandidate) > scoreDisplayCasing(cleanCurrent)
    ? cleanCandidate
    : cleanCurrent;
}

export function makeDeterministicPlayerId(liquipediaSlug: string): string {
  const normalized = liquipediaSlug.trim().replace(/_/g, " ").replace(/\s+/g, " ");
  const asciiPart = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const hash = createHash("sha256").update(normalized.toLowerCase()).digest("hex").slice(0, 8);
  return asciiPart.length > 0 ? `p_${asciiPart}_${hash}` : `p_${hash}`;
}

function extractDisambiguator(slug: string): string | null {
  const match = slug.match(/\(([^)]+)\)\s*$/);
  return match?.[1]?.trim().toLowerCase() ?? null;
}

function stripDisambiguator(slug: string): string {
  return slug.replace(/\s*\([^)]+\)\s*$/, "").trim();
}

/**
 * Deduplicating player registry that prevents case/whitespace splits (e.g. `paraboy` vs `Paraboy`)
 * and merges bare handles into uniquely disambiguated records while preserving distinct players
 * with different parenthetical disambiguators.
 */
export class PlayerRegistry {
  private readonly bySlugNorm = new Map<string, PlayerRecord>();
  private readonly byAliasNorm = new Map<string, PlayerRecord[]>();
  private readonly redirectToCanonical = new Map<string, string>();
  private readonly uniqueRecords = new Set<PlayerRecord>();

  /**
   * Registers a MediaWiki redirect (`fromSlug -> canonicalTitle`, e.g. `Qz -> Qzz`, `雕稳健 -> Eagle`)
   * so both spellings deterministically collapse into one canonical PlayerRecord.
   */
  public registerCanonicalRedirect(fromSlug: string, canonicalTitle: string): void {
    const cleanFrom = fromSlug.trim().replace(/_/g, " ").replace(/\s+/g, " ");
    const cleanTo = canonicalTitle.trim().replace(/_/g, " ").replace(/\s+/g, " ");
    if (cleanFrom.length === 0 || cleanTo.length === 0) {
      return;
    }
    const fromNorm = normalizePlayerKey(cleanFrom);
    if (fromNorm.length > 0) {
      this.redirectToCanonical.set(fromNorm, cleanTo);
    }
  }

  public resolveCanonicalSlug(rawSlug: string): string {
    const cleaned = rawSlug.trim().replace(/_/g, " ").replace(/\s+/g, " ");
    let current = cleaned;
    const visited = new Set<string>();
    for (let hop = 0; hop < 6; hop += 1) {
      const norm = normalizePlayerKey(current);
      if (visited.has(norm)) {
        break;
      }
      visited.add(norm);
      const next = this.redirectToCanonical.get(norm);
      if (!next || normalizePlayerKey(next) === norm) {
        break;
      }
      current = next;
    }
    return current;
  }

  private registerAliasIndex(
    record: PlayerRecord,
    alias: string,
    aliasType: PlayerAliasType,
  ): void {
    const cleaned = alias.trim();
    if (cleaned.length === 0) {
      return;
    }
    const norm = normalizePlayerKey(cleaned);
    if (norm.length === 0) {
      return;
    }
    const existing = record.aliases.get(norm);
    if (!existing) {
      record.aliases.set(norm, { alias: cleaned, aliasType });
    } else {
      existing.alias = preferCanonicalDisplayCasing(existing.alias, cleaned);
    }
    const list = this.byAliasNorm.get(norm) ?? [];
    if (!list.includes(record)) {
      list.push(record);
      this.byAliasNorm.set(norm, list);
    }
  }

  public upsertPlayer(input: UpsertPlayerInput): PlayerRecord {
    const rawCleanSlug = input.liquipediaSlug.trim().replace(/_/g, " ").replace(/\s+/g, " ");
    const cleanSlug = this.resolveCanonicalSlug(rawCleanSlug);
    const rawHandle = (
      input.handle.trim() ||
      stripDisambiguator(rawCleanSlug) ||
      cleanSlug
    ).replace(/\s+/g, " ");
    const bareCanonicalSlug = stripDisambiguator(cleanSlug);
    const cleanHandle =
      normalizePlayerKey(cleanSlug) !== normalizePlayerKey(rawCleanSlug) &&
      CJK_CHAR_REGEX.test(bareCanonicalSlug) &&
      normalizePlayerKey(rawHandle) === normalizePlayerKey(rawCleanSlug)
        ? bareCanonicalSlug
        : rawHandle;
    const slugNorm = normalizePlayerKey(cleanSlug);
    const rawSlugNorm = normalizePlayerKey(rawCleanSlug);
    const handleNorm = normalizePlayerKey(cleanHandle);
    const incomingDisambig = extractDisambiguator(cleanSlug);

    let record = this.bySlugNorm.get(slugNorm) ?? this.bySlugNorm.get(rawSlugNorm);

    // 1. Bare slug lookup via unique alias match (e.g. `Suk` -> existing `Suk (Feng Shujie)`)
    //    Guard against collapsing a bare staff handle (e.g. coach `Ydd`) into a disambiguated player (`Ydd (Liu Bo)`).
    if (!record && !incomingDisambig) {
      const candidates = this.byAliasNorm.get(slugNorm);
      if (candidates && candidates.length === 1 && candidates[0]) {
        const candidate = candidates[0];
        const candidateIsDisambiguated = Boolean(extractDisambiguator(candidate.liquipediaSlug));
        const incomingIsStaff = Boolean(input.role && input.role !== "player");
        const candidateIsStaff = candidate.primaryRole !== "player";
        if (!candidateIsDisambiguated || incomingIsStaff === candidateIsStaff) {
          record = candidate;
        }
      }
    }

    // 2. Disambiguated slug matching an earlier bare record (e.g. `Suk (Feng Shujie)` after bare `Suk`),
    //    STRICTLY guarded against collapsing two distinct people (e.g. LGD `天` / Li Haokui vs TC `Tian (Huang Yi)`).
    if (!record && incomingDisambig) {
      const bareKey = normalizePlayerKey(stripDisambiguator(cleanSlug));
      const bareRecord = this.bySlugNorm.get(bareKey);
      if (bareRecord && !extractDisambiguator(bareRecord.liquipediaSlug)) {
        const disambigNorm = normalizePlayerKey(incomingDisambig);
        const barePinyinNorm = bareRecord.realNamePinyin
          ? normalizePlayerKey(bareRecord.realNamePinyin)
          : "";
        const isGenericDisambig =
          disambigNorm.includes("player") ||
          disambigNorm.includes("chinese") ||
          disambigNorm.includes("pubg");
        const realNameConflicts =
          !isGenericDisambig && barePinyinNorm.length > 0 && barePinyinNorm !== disambigNorm;
        const scriptConflicts =
          CJK_CHAR_REGEX.test(bareRecord.currentHandle) !== CJK_CHAR_REGEX.test(cleanHandle);

        if (!realNameConflicts && !scriptConflicts) {
          record = bareRecord;
          // Upgrade record's slug to the authoritative disambiguated slug and keep both keys indexed
          record.liquipediaSlug = cleanSlug;
          this.bySlugNorm.set(slugNorm, record);
        }
      }
    }

    // 3. Fallback: handle-based lookup when handle differs from slug and neither conflicts on disambiguator
    if (!record && !incomingDisambig && handleNorm !== slugNorm) {
      const byHandle = this.bySlugNorm.get(handleNorm);
      if (byHandle) {
        record = byHandle;
      }
    }

    if (!record) {
      record = {
        id: makeDeterministicPlayerId(cleanSlug),
        liquipediaSlug: cleanSlug,
        currentHandle: cleanHandle,
        realNameZh: input.realNameZh ?? null,
        realNamePinyin: input.realNamePinyin ?? null,
        nationality: normalizeNationality(input.nationality, "cn"),
        primaryRole: input.role ?? "player",
        status: input.status ?? "active",
        wikiStatus: null,
        currentFranchiseId: input.franchiseId ?? null,
        latestEventDate: input.eventDate ?? "1970-01-01",
        aliases: new Map(),
      };
      this.bySlugNorm.set(slugNorm, record);
      this.uniqueRecords.add(record);
    } else {
      // Index the incoming slugNorm to this canonical record as well
      if (!this.bySlugNorm.has(slugNorm)) {
        this.bySlugNorm.set(slugNorm, record);
      }

      // Upgrade slug casing if same normalized slug (e.g. `paraboy` -> `Paraboy`)
      if (normalizePlayerKey(record.liquipediaSlug) === slugNorm) {
        record.liquipediaSlug = preferCanonicalDisplayCasing(record.liquipediaSlug, cleanSlug);
      }

      if (input.realNameZh && !record.realNameZh) {
        record.realNameZh = input.realNameZh;
      }
      if (input.realNamePinyin && !record.realNamePinyin) {
        record.realNamePinyin = input.realNamePinyin;
      }
      if (input.nationality) {
        const incomingNat = normalizeNationality(input.nationality, "cn");
        if (record.nationality === "cn" && incomingNat !== "cn") {
          record.nationality = incomingNat;
        }
      }
      if (input.role && input.role !== "player" && record.primaryRole === "player") {
        record.primaryRole = input.role;
      }

      // Always upgrade handle casing if it is the same handle with better capitalization
      if (normalizePlayerKey(record.currentHandle) === handleNorm) {
        record.currentHandle = preferCanonicalDisplayCasing(record.currentHandle, cleanHandle);
      }

      const incomingDate = input.eventDate ?? "1970-01-01";
      const existingHasCjk = CJK_CHAR_REGEX.test(record.currentHandle);
      const incomingHasCjk = CJK_CHAR_REGEX.test(cleanHandle);

      // When a bilingual redirect merges e.g. `Eagle` + `雕稳健`, prefer the familiar Chinese PEL handle
      if (!existingHasCjk && incomingHasCjk && !cleanHandle.includes("(")) {
        record.currentHandle = cleanHandle;
      }

      if (input.preferAuthoritativeStatus || incomingDate >= record.latestEventDate) {
        if (input.status) {
          record.status = input.status;
        }
        if (input.franchiseId !== undefined) {
          record.currentFranchiseId = input.franchiseId;
        }
        if (cleanHandle.length > 0 && !cleanHandle.includes("(")) {
          if (normalizePlayerKey(record.currentHandle) === handleNorm) {
            record.currentHandle = preferCanonicalDisplayCasing(record.currentHandle, cleanHandle);
          } else if (!existingHasCjk || incomingHasCjk) {
            // Avoid overwriting a familiar Chinese PEL handle (e.g. `雕稳健`) with an English redirect (`Eagle`)
            record.currentHandle = cleanHandle;
          }
        }
        if (incomingDate > record.latestEventDate) {
          record.latestEventDate = incomingDate;
        }
      }
    }

    if (rawSlugNorm !== slugNorm && !this.bySlugNorm.has(rawSlugNorm)) {
      this.bySlugNorm.set(rawSlugNorm, record);
    }
    this.registerAliasIndex(record, cleanHandle, "handle");
    if (rawCleanSlug !== cleanHandle && rawCleanSlug !== cleanSlug) {
      this.registerAliasIndex(record, rawCleanSlug, "liquipedia_link");
    }
    if (cleanSlug !== cleanHandle) {
      this.registerAliasIndex(record, cleanSlug, "liquipedia_link");
    }
    if (record.realNameZh) {
      this.registerAliasIndex(record, record.realNameZh, "real_name_zh");
    }
    if (record.realNamePinyin) {
      this.registerAliasIndex(record, record.realNamePinyin, "real_name_pinyin");
    }

    return record;
  }

  public addManualAlias(slug: string, alias: string, aliasType: PlayerAliasType): void {
    const cleanSlug = slug.trim().replace(/_/g, " ").replace(/\s+/g, " ");
    const slugNorm = normalizePlayerKey(cleanSlug);
    const record = this.bySlugNorm.get(slugNorm) ?? this.findBySlugOrAlias(cleanSlug);
    if (!record) {
      return;
    }

    // Upgrade canonical slug & handle casing from curated manual-aliases.json (e.g. `paraboy` -> `Paraboy`)
    if (normalizePlayerKey(record.liquipediaSlug) === slugNorm) {
      record.liquipediaSlug = preferCanonicalDisplayCasing(record.liquipediaSlug, cleanSlug);
    }
    const bareCanonical = stripDisambiguator(cleanSlug);
    if (normalizePlayerKey(record.currentHandle) === normalizePlayerKey(bareCanonical)) {
      record.currentHandle = preferCanonicalDisplayCasing(record.currentHandle, bareCanonical);
    }
    if (aliasType === "real_name_zh") {
      record.realNameZh = alias.trim();
    }
    if (aliasType === "real_name_pinyin") {
      record.realNamePinyin = alias.trim();
    }
    if (
      aliasType === "handle" &&
      normalizePlayerKey(record.currentHandle) === normalizePlayerKey(alias)
    ) {
      record.currentHandle = preferCanonicalDisplayCasing(record.currentHandle, alias);
    }

    this.registerAliasIndex(record, alias, aliasType);
  }

  /**
   * Enriches an existing canonical player with authoritative `{{Infobox player}}` metadata:
   * - Upgrades obsolete English short handles (e.g. `Qz` -> `Qzz`) while keeping familiar CJK handles (e.g. `诚c`, `雕稳健`);
   * - Backfills `realNameZh` & `realNamePinyin` (e.g. `张庆波` / `Zhang Qingbo`);
   * - Indexes `id`, `localId` (`青稚`), and all `alternateIds` (`Qz`, `花痴`, etc.) in `player_aliases`.
   */
  public applyPlayerInfobox(infobox: ParsedPlayerInfobox): void {
    const record =
      this.bySlugNorm.get(normalizePlayerKey(infobox.canonicalTitle)) ??
      this.findBySlugOrAlias(infobox.canonicalTitle);
    if (!record) {
      return;
    }

    // Guard against cross-region homonym Infobox pollution
    // (e.g. Saudi `Hope` -> Chinese NV coach `Hope`, or Malaysian `Alex` -> Mongolian `Alex (Mongolian Player)`)
    if (infobox.country) {
      const infoboxNat = normalizeNationality(infobox.country, "");
      if (infoboxNat.length === 2 && !areNationalitiesCompatible(record.nationality, infoboxNat)) {
        return;
      }
    }

    if (infobox.realNameZh && !record.realNameZh) {
      record.realNameZh = infobox.realNameZh;
      this.registerAliasIndex(record, infobox.realNameZh, "real_name_zh");
    }
    if (infobox.realNamePinyin && !record.realNamePinyin) {
      record.realNamePinyin = infobox.realNamePinyin;
      this.registerAliasIndex(record, infobox.realNamePinyin, "real_name_pinyin");
    }
    if (infobox.wikiStatus) {
      record.wikiStatus = infobox.wikiStatus;
    }

    const bareTitle = stripDisambiguator(infobox.canonicalTitle);
    const hasCjkHandle = CJK_CHAR_REGEX.test(record.currentHandle);

    if (!hasCjkHandle && infobox.id && !infobox.id.includes("(")) {
      const preferredEnglish =
        normalizePlayerKey(infobox.id) === normalizePlayerKey(bareTitle)
          ? preferCanonicalDisplayCasing(infobox.id, bareTitle)
          : infobox.id;
      record.currentHandle = preferredEnglish;
    }

    if (infobox.id) {
      this.registerAliasIndex(record, infobox.id, "handle");
    }
    if (infobox.localId) {
      this.registerAliasIndex(record, infobox.localId, "nickname");
    }
    for (const alt of infobox.alternateIds) {
      this.registerAliasIndex(record, alt, "nickname");
    }
    if (bareTitle.length > 0 && bareTitle !== record.currentHandle) {
      this.registerAliasIndex(record, bareTitle, "liquipedia_link");
    }
  }

  public findBySlugOrAlias(raw: string): PlayerRecord | null {
    const norm = normalizePlayerKey(raw);
    if (norm.length === 0) {
      return null;
    }
    const exact = this.bySlugNorm.get(norm);
    if (exact) {
      return exact;
    }
    const candidates = this.byAliasNorm.get(norm);
    if (candidates && candidates.length === 1 && candidates[0]) {
      return candidates[0];
    }
    return null;
  }

  /**
   * Backfills missing `realNameZh` / `realNamePinyin` metadata from Liquipedia team-page
   * `{{ActiveOrganizationAuto}}` / `{{FormerOrganizationAuto}}` rows onto already-registered
   * 2021–2026 personnel without creating out-of-scope pre-2021 orphan records or overriding status.
   */
  public enrichFromOrganizationMember(member: {
    liquipediaSlug: string;
    handle: string;
    realNameZh: string | null;
    realNamePinyin: string | null;
  }): boolean {
    if (!member.realNameZh && !member.realNamePinyin) {
      return false;
    }
    const resolvedSlug = this.resolveCanonicalSlug(member.liquipediaSlug);
    const slugNorm = normalizePlayerKey(resolvedSlug);
    const rawNorm = normalizePlayerKey(member.liquipediaSlug);
    const handleNorm = normalizePlayerKey(member.handle);

    // Prefer exact slug match so bare `ydd` enriches TEC coach `Ydd` without colliding with `Ydd (Liu Bo)`
    const record =
      this.bySlugNorm.get(slugNorm) ??
      this.bySlugNorm.get(rawNorm) ??
      this.bySlugNorm.get(handleNorm);
    if (!record) {
      return false;
    }

    let enriched = false;
    if (member.realNameZh && !record.realNameZh) {
      record.realNameZh = member.realNameZh;
      this.registerAliasIndex(record, member.realNameZh, "real_name_zh");
      enriched = true;
    }
    if (member.realNamePinyin && !record.realNamePinyin) {
      record.realNamePinyin = member.realNamePinyin;
      this.registerAliasIndex(record, member.realNamePinyin, "real_name_pinyin");
      enriched = true;
    }
    return enriched;
  }

  public all(): PlayerRecord[] {
    return [...this.uniqueRecords];
  }
}

function subtractOneDayIso(isoDate: string): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(ms)) {
    return isoDate;
  }
  const prev = new Date(ms - 86_400_000);
  const y = prev.getUTCFullYear();
  const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const d = String(prev.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function minIsoDate(a: string, b: string): string {
  return a.localeCompare(b) <= 0 ? a : b;
}

function isFuzzyYearOrUnknownDate(raw: string, precision: DatePrecision): boolean {
  if (precision === "unknown" || precision === "year") {
    return true;
  }
  return raw.includes("??");
}

interface PlayerBoundaryEvent {
  date: string;
  franchiseId: string | null;
  kind: "transfer_out" | "transfer_in" | "retire_or_release" | "squad_join";
}

/**
 * Builds clean, mathematically bounded `season_rosters` strictly within the 14 official PEL seasons.
 * Fixes the 17+ season overflow bug by:
 * 1. Never expanding `unknown` or `??`/year-fuzzy dates across multi-season ranges;
 * 2. Bounding `FormerSquadAuto` (and `InactiveSquadAuto`) rows missing `leavedate` using the
 *    player's next transfer/join date, or capping to at most the single join season (1 season);
 * 3. Capping all active stints strictly at `2026-Summer` (`2026-08-30`), or earlier if a newer
 *    transfer shows the player left that club.
 */
export function buildBoundedSeasonRosters(params: {
  squadMembers: ReadonlyArray<{ franchiseId: string; member: ParsedSquadMember }>;
  transfers: readonly RosterTransferInput[];
  playerRegistry: PlayerRegistry;
  tournamentRosters?: readonly TournamentRosterInput[];
}): {
  rosterRows: BoundedSeasonRosterRow[];
  franchiseActiveSeasons: Map<string, Set<OfficialPelSeasonCode>>;
} {
  const { squadMembers, transfers, playerRegistry, tournamentRosters = [] } = params;
  const playerById = new Map(playerRegistry.all().map((p) => [p.id, p]));
  const seasonByCode = new Map(OFFICIAL_PEL_SEASONS.map((s) => [s.code, s]));

  // Collect chronological boundary events per player for bounding missing leftDates
  const eventsByPlayer = new Map<string, PlayerBoundaryEvent[]>();
  const pushBoundary = (playerId: string, ev: PlayerBoundaryEvent): void => {
    const list = eventsByPlayer.get(playerId) ?? [];
    list.push(ev);
    eventsByPlayer.set(playerId, list);
  };

  for (const tr of transfers) {
    if (isFuzzyYearOrUnknownDate(tr.rawDateText, tr.datePrecision)) {
      continue;
    }
    if (tr.fromFranchiseId && tr.fromFranchiseId !== tr.toFranchiseId) {
      pushBoundary(tr.playerId, {
        date: tr.transferDate,
        franchiseId: tr.fromFranchiseId,
        kind:
          tr.transferType === "retire" || tr.transferType === "release"
            ? "retire_or_release"
            : "transfer_out",
      });
    }
    if (tr.toFranchiseId) {
      pushBoundary(tr.playerId, {
        date: tr.transferDate,
        franchiseId: tr.toFranchiseId,
        kind: "transfer_in",
      });
    }
  }

  for (const { franchiseId, member } of squadMembers) {
    if (!member.joinedDate || isFuzzyYearOrUnknownDate(member.joinedRaw, member.joinedPrecision)) {
      continue;
    }
    const player = playerRegistry.findBySlugOrAlias(member.liquipediaSlug);
    if (!player) {
      continue;
    }
    pushBoundary(player.id, {
      date: member.joinedDate,
      franchiseId,
      kind: "squad_join",
    });
  }

  for (const list of eventsByPlayer.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
  }

  const findNextDepartureBound = (
    playerId: string,
    franchiseId: string,
    joinedDate: string,
  ): string | null => {
    const events = eventsByPlayer.get(playerId);
    if (!events) {
      return null;
    }
    for (const ev of events) {
      if (ev.date <= joinedDate) {
        continue;
      }
      if (
        (ev.kind === "transfer_out" || ev.kind === "retire_or_release") &&
        ev.franchiseId === franchiseId
      ) {
        return subtractOneDayIso(ev.date);
      }
      if (
        (ev.kind === "transfer_in" || ev.kind === "squad_join") &&
        ev.franchiseId !== null &&
        ev.franchiseId !== franchiseId
      ) {
        return subtractOneDayIso(ev.date);
      }
    }
    return null;
  };

  const rosterMap = new Map<string, BoundedSeasonRosterRow>();
  const franchiseActiveSeasons = new Map<string, Set<OfficialPelSeasonCode>>();
  const markFranchiseSeason = (franchiseId: string, seasonCode: OfficialPelSeasonCode): void => {
    const set = franchiseActiveSeasons.get(franchiseId) ?? new Set<OfficialPelSeasonCode>();
    set.add(seasonCode);
    franchiseActiveSeasons.set(franchiseId, set);
  };

  // 0. Authoritative ground truth: official PEL tournament page rosters (2021-S1 .. 2026-Summer).
  //    Any season that has official tournament rosters is locked against heuristic extrapolation so
  //    retired/inactive players never bleed into seasons where they were not registered.
  const authoritativeSeasons = new Set<OfficialPelSeasonCode>();
  for (const entry of tournamentRosters) {
    authoritativeSeasons.add(entry.seasonCode);
    markFranchiseSeason(entry.franchiseId, entry.seasonCode);
    const key = `${entry.franchiseId}::${entry.playerId}::${entry.seasonCode}`;
    const existing = rosterMap.get(key);
    const meta = seasonByCode.get(entry.seasonCode);
    if (!existing) {
      rosterMap.set(key, {
        franchiseId: entry.franchiseId,
        playerId: entry.playerId,
        seasonCode: entry.seasonCode,
        role: entry.role,
        joinedDate: meta?.startDate ?? null,
        leftDate: meta?.endDate ?? null,
      });
    } else if (existing.role !== "player" && entry.role === "player") {
      existing.role = "player";
    }
  }

  // 0b. Reconcile stale Liquipedia tournament copy-paste duplicates:
  //     If a person appears on two clubs (A, B) in the same season's tournament rosters,
  //     and their latest pre-season transfer explicitly moved them from A -> B, drop stale club A.
  const rostersByPlayerSeason = new Map<string, BoundedSeasonRosterRow[]>();
  for (const row of rosterMap.values()) {
    const psKey = `${row.playerId}::${row.seasonCode}`;
    const list = rostersByPlayerSeason.get(psKey) ?? [];
    list.push(row);
    rostersByPlayerSeason.set(psKey, list);
  }
  const transfersByPlayerSorted = new Map<string, RosterTransferInput[]>();
  for (const tr of transfers) {
    const list = transfersByPlayerSorted.get(tr.playerId) ?? [];
    list.push(tr);
    transfersByPlayerSorted.set(tr.playerId, list);
  }
  for (const list of transfersByPlayerSorted.values()) {
    list.sort((a, b) => a.transferDate.localeCompare(b.transferDate));
  }
  for (const group of rostersByPlayerSeason.values()) {
    if (group.length <= 1) {
      continue;
    }
    const first = group[0];
    if (!first) {
      continue;
    }
    const seasonStart = seasonByCode.get(first.seasonCode)?.startDate;
    if (!seasonStart) {
      continue;
    }
    const clubsInSeason = new Set(group.map((r) => r.franchiseId));
    const priorTransfers = (transfersByPlayerSorted.get(first.playerId) ?? []).filter(
      (tr) => tr.transferDate < seasonStart,
    );
    const latestPrior = priorTransfers[priorTransfers.length - 1];
    if (
      latestPrior?.fromFranchiseId &&
      latestPrior.toFranchiseId &&
      latestPrior.fromFranchiseId !== latestPrior.toFranchiseId &&
      clubsInSeason.has(latestPrior.fromFranchiseId) &&
      clubsInSeason.has(latestPrior.toFranchiseId)
    ) {
      rosterMap.delete(`${latestPrior.fromFranchiseId}::${first.playerId}::${first.seasonCode}`);
    }
  }

  // 1. Expand bounded squad intervals (fallback only for seasons lacking official tournament rosters)
  for (const { franchiseId, member } of squadMembers) {
    const player = playerRegistry.findBySlugOrAlias(member.liquipediaSlug);
    if (!player || !member.joinedDate) {
      continue;
    }

    // Rule: strictly forbid `unknown` or `??` / year-only fuzzy join dates from expanding across cycles
    if (isFuzzyYearOrUnknownDate(member.joinedRaw, member.joinedPrecision)) {
      continue;
    }

    const cleanLeftDate =
      member.leftDate && !isFuzzyYearOrUnknownDate(member.leftRaw, member.leftPrecision)
        ? member.leftDate
        : null;

    let seasons: OfficialPelSeasonCode[] = [];
    let resolvedLeftDate: string | null = cleanLeftDate;

    if (cleanLeftDate !== null) {
      const cappedLeft = minIsoDate(cleanLeftDate, LATEST_OFFICIAL_PEL_SEASON_END);
      resolvedLeftDate = cappedLeft;
      seasons = expandDateRangeToOfficialPelSeasons(member.joinedDate, cappedLeft);
    } else if (member.squadSection === "active") {
      // Active squad member: cap at next club departure if team page is stale, otherwise 2026-Summer
      const staleBound = findNextDepartureBound(player.id, franchiseId, member.joinedDate);
      const effectiveEnd =
        staleBound && staleBound >= member.joinedDate
          ? minIsoDate(staleBound, LATEST_OFFICIAL_PEL_SEASON_END)
          : LATEST_OFFICIAL_PEL_SEASON_END;
      resolvedLeftDate = staleBound && staleBound >= member.joinedDate ? effectiveEnd : null;
      seasons = expandDateRangeToOfficialPelSeasons(member.joinedDate, effectiveEnd);
    } else {
      // Former / Inactive squad member missing leavedate:
      // 1) Prefer next transfer/join event as upper bound;
      // 2) If still none, cap to AT MOST the single join season (1 season). Never extend indefinitely!
      const nextBound = findNextDepartureBound(player.id, franchiseId, member.joinedDate);
      if (nextBound && nextBound >= member.joinedDate) {
        const capped = minIsoDate(nextBound, LATEST_OFFICIAL_PEL_SEASON_END);
        resolvedLeftDate = capped;
        seasons = expandDateRangeToOfficialPelSeasons(member.joinedDate, capped);
      } else {
        const singleSeason = mapDateToOfficialPelSeason(member.joinedDate);
        if (singleSeason) {
          seasons = [singleSeason.code];
          resolvedLeftDate = singleSeason.endDate;
        }
      }
    }

    for (const seasonCode of seasons) {
      if (authoritativeSeasons.has(seasonCode)) {
        continue;
      }
      markFranchiseSeason(franchiseId, seasonCode);
      const key = `${franchiseId}::${player.id}::${seasonCode}`;
      if (!rosterMap.has(key)) {
        rosterMap.set(key, {
          franchiseId,
          playerId: player.id,
          seasonCode,
          role: member.role,
          joinedDate: member.joinedDate,
          leftDate: resolvedLeftDate,
        });
      }
    }
  }

  // 2. Expand continuous club tenures from chronological transfer events
  //    (fixes missing teammates on clubs whose Liquipedia page uses Lua ActiveSquadAuto without hardcoded rows)
  const transfersByPlayer = new Map<string, RosterTransferInput[]>();
  for (const tr of transfers) {
    if (!isOfficialPelSeasonCode(tr.seasonCode)) {
      continue;
    }
    if (isFuzzyYearOrUnknownDate(tr.rawDateText, tr.datePrecision)) {
      continue;
    }
    if (tr.fromFranchiseId) {
      markFranchiseSeason(tr.fromFranchiseId, tr.seasonCode);
    }
    if (tr.toFranchiseId) {
      markFranchiseSeason(tr.toFranchiseId, tr.seasonCode);
    }
    const list = transfersByPlayer.get(tr.playerId) ?? [];
    list.push(tr);
    transfersByPlayer.set(tr.playerId, list);
  }

  for (const [playerId, playerTransfers] of transfersByPlayer.entries()) {
    const player = playerById.get(playerId);
    const role: PersonRole = player?.primaryRole ?? "player";
    const sorted = [...playerTransfers].sort((a, b) =>
      a.transferDate.localeCompare(b.transferDate),
    );

    for (let i = 0; i < sorted.length; i += 1) {
      const tr = sorted[i];
      if (!tr || !isOfficialPelSeasonCode(tr.seasonCode)) {
        continue;
      }

      // 2a. If player's earliest transfer departs from a PEL club with no prior squad/arrival row at that club,
      //     credit them with the latest official season that started strictly before `tr.transferDate`.
      if (i === 0 && tr.fromFranchiseId && tr.fromFranchiseId !== tr.toFranchiseId) {
        const fromId = tr.fromFranchiseId;
        const alreadyHasFromClub = [...rosterMap.values()].some(
          (row) => row.playerId === playerId && row.franchiseId === fromId,
        );
        if (!alreadyHasFromClub) {
          let prevSeason: OfficialPelSeasonCode | null = null;
          for (const season of OFFICIAL_PEL_SEASONS) {
            if (season.startDate < tr.transferDate) {
              prevSeason = season.code;
            }
          }
          if (prevSeason && !authoritativeSeasons.has(prevSeason)) {
            const prevDate = subtractOneDayIso(tr.transferDate);
            markFranchiseSeason(fromId, prevSeason);
            const preKey = `${fromId}::${playerId}::${prevSeason}`;
            if (!rosterMap.has(preKey)) {
              rosterMap.set(preKey, {
                franchiseId: fromId,
                playerId,
                seasonCode: prevSeason,
                role,
                joinedDate: null,
                leftDate: prevDate,
              });
            }
          }
        }
      }

      if (!tr.toFranchiseId) {
        continue;
      }

      // Skip inactive/bench-only internal status changes from expanding active tenure
      if (tr.transferType === "status_change" && tr.fromFranchiseId === tr.toFranchiseId) {
        continue;
      }

      const clubId = tr.toFranchiseId;
      const startDate = tr.transferDate;
      const nextDeparture = findNextDepartureBound(playerId, clubId, startDate);

      let tenureSeasons: OfficialPelSeasonCode[] = [];
      let resolvedLeftDate: string | null = null;

      if (nextDeparture && nextDeparture >= startDate) {
        const capped = minIsoDate(nextDeparture, LATEST_OFFICIAL_PEL_SEASON_END);
        resolvedLeftDate = capped;
        tenureSeasons = expandDateRangeToOfficialPelSeasons(startDate, capped);
      } else if (player && player.status === "active" && player.currentFranchiseId === clubId) {
        // Player is still currently active at this club -> continuous tenure through 2026-Summer
        tenureSeasons = expandDateRangeToOfficialPelSeasons(
          startDate,
          LATEST_OFFICIAL_PEL_SEASON_END,
        );
        resolvedLeftDate = null;
      }

      // Always include the confirmed arrival season itself (handles pre-season winter windows like Jan 2024 -> 2024-Spring)
      const seasonSet = new Set<OfficialPelSeasonCode>(tenureSeasons);
      seasonSet.add(tr.seasonCode);

      for (const seasonCode of seasonSet) {
        if (authoritativeSeasons.has(seasonCode)) {
          continue;
        }
        markFranchiseSeason(clubId, seasonCode);
        const key = `${clubId}::${playerId}::${seasonCode}`;
        if (!rosterMap.has(key)) {
          rosterMap.set(key, {
            franchiseId: clubId,
            playerId,
            seasonCode,
            role,
            joinedDate: startDate,
            leftDate: resolvedLeftDate,
          });
        }
      }
    }
  }

  return {
    rosterRows: [...rosterMap.values()],
    franchiseActiveSeasons,
  };
}

export interface ReconcilableTransfer {
  playerId: string;
  fromFranchiseId?: string | null;
  toFranchiseId?: string | null;
  transferDate: string;
  seasonCode: string;
  transferType: string;
  roleTo?: string | null;
}

const LATEST_SEASON_CODE: OfficialPelSeasonCode = "2026-Summer";
const LATEST_SEASON_START_DATE =
  OFFICIAL_PEL_SEASONS.find((s) => s.code === LATEST_SEASON_CODE)?.startDate ?? "2026-05-28";

/**
 * Reconciles player active status / `currentFranchiseId` strictly against the latest official PEL
 * tournament roster (`2026-Summer`) + post-`2026-05-28` confirmed transfers, eliminating zombie
 * retired/inactive players from every club's active roster.
 * Also refines earliest-career `free_agent_in` records into `debut_join` ("签约入队").
 */
export function reconcilePlayerStatusesAndDebutTypes<T extends ReconcilableTransfer>(params: {
  playerRegistry: PlayerRegistry;
  tournamentRosters: readonly TournamentRosterInput[];
  transfers: readonly T[];
}): {
  activePlayersCount: number;
  retiredPlayersCount: number;
  inactivePlayersCount: number;
  freeAgentPlayersCount: number;
  debutRefinedCount: number;
} {
  const { playerRegistry, tournamentRosters, transfers } = params;
  const seasonStartByCode = new Map(OFFICIAL_PEL_SEASONS.map((s) => [s.code, s.startDate]));

  const latestRosterByPlayer = new Map<string, { franchiseId: string; role: PersonRole }>();
  const earliestRosterDateByPlayer = new Map<string, string>();

  for (const entry of tournamentRosters) {
    const startDate = seasonStartByCode.get(entry.seasonCode);
    if (startDate) {
      const prev = earliestRosterDateByPlayer.get(entry.playerId);
      if (!prev || startDate < prev) {
        earliestRosterDateByPlayer.set(entry.playerId, startDate);
      }
    }
    if (entry.seasonCode === LATEST_SEASON_CODE) {
      const existing = latestRosterByPlayer.get(entry.playerId);
      if (!existing || (existing.role !== "player" && entry.role === "player")) {
        latestRosterByPlayer.set(entry.playerId, {
          franchiseId: entry.franchiseId,
          role: entry.role,
        });
      }
    }
  }

  const transfersByPlayer = new Map<string, T[]>();
  for (const tr of transfers) {
    const list = transfersByPlayer.get(tr.playerId) ?? [];
    list.push(tr);
    transfersByPlayer.set(tr.playerId, list);
  }

  let debutRefinedCount = 0;
  for (const [playerId, list] of transfersByPlayer.entries()) {
    list.sort((a, b) => a.transferDate.localeCompare(b.transferDate));
    const first = list[0];
    if (first && first.transferType === "free_agent_in") {
      const earliestRoster = earliestRosterDateByPlayer.get(playerId);
      if (!earliestRoster || first.transferDate <= earliestRoster) {
        first.transferType = "debut_join";
        debutRefinedCount += 1;
      }
    }
  }

  const hasLatestTournamentData = latestRosterByPlayer.size > 0;
  let activePlayersCount = 0;
  let retiredPlayersCount = 0;
  let inactivePlayersCount = 0;
  let freeAgentPlayersCount = 0;

  for (const player of playerRegistry.all()) {
    const playerTransfers = transfersByPlayer.get(player.id) ?? [];
    const latestTransfer = playerTransfers[playerTransfers.length - 1] ?? null;
    const latestRoster = latestRosterByPlayer.get(player.id) ?? null;

    if (hasLatestTournamentData) {
      // Check if there is a confirmed transfer strictly after 2026-Summer opened (2026-05-28)
      const postSeasonStartTransfer =
        latestTransfer && latestTransfer.transferDate > LATEST_SEASON_START_DATE
          ? latestTransfer
          : null;

      if (postSeasonStartTransfer) {
        if (postSeasonStartTransfer.transferType === "retire") {
          player.status = "retired";
          player.currentFranchiseId = null;
        } else if (
          postSeasonStartTransfer.toFranchiseId === null ||
          postSeasonStartTransfer.toFranchiseId === undefined
        ) {
          player.status = "free_agent";
          player.currentFranchiseId = null;
        } else if ((postSeasonStartTransfer.roleTo ?? "").toLowerCase().includes("inactive")) {
          player.status = "inactive";
          player.currentFranchiseId = postSeasonStartTransfer.toFranchiseId;
        } else {
          player.status = "active";
          player.currentFranchiseId = postSeasonStartTransfer.toFranchiseId;
        }
      } else if (latestRoster) {
        player.status = "active";
        player.currentFranchiseId = latestRoster.franchiseId;
        player.primaryRole = latestRoster.role;
      } else {
        // Not registered on ANY PEL club in 2026-Summer and no post-Summer PEL arrival
        player.currentFranchiseId = null;
        if (latestTransfer?.transferType === "retire" || player.wikiStatus === "retired") {
          player.status = "retired";
        } else if (
          latestTransfer?.transferType === "release" ||
          latestTransfer?.transferType === "external_out"
        ) {
          player.status = "free_agent";
        } else {
          player.status = "inactive";
        }
      }
    }

    if (player.status === "active") activePlayersCount += 1;
    else if (player.status === "retired") retiredPlayersCount += 1;
    else if (player.status === "inactive") inactivePlayersCount += 1;
    else freeAgentPlayersCount += 1;
  }

  return {
    activePlayersCount,
    retiredPlayersCount,
    inactivePlayersCount,
    freeAgentPlayersCount,
    debutRefinedCount,
  };
}

export interface CoalescableStaffTransfer {
  sourceKey: string;
  playerId: string;
  fromFranchiseId?: string | null;
  toFranchiseId?: string | null;
  fromExternalTeam?: string | null;
  toExternalTeam?: string | null;
  transferDate: string;
  rawDateText: string;
  datePrecision?: DatePrecision;
  seasonCode: string;
  windowType: string;
  transferType: string;
  roleFrom?: string | null;
  roleTo?: string | null;
  feeCny?: number | null;
  sourceUrl?: string | null;
  sourcePage?: string | null;
  notes?: string | null;
}

function isoDateDiffDays(isoA: string, isoB: string): number {
  const msA = Date.parse(`${isoA}T00:00:00Z`);
  const msB = Date.parse(`${isoB}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.abs(Math.round((msA - msB) / 86_400_000));
}

/**
 * Coalesces split staff announcements within `maxGapDays` (default 1 day) where a coach/manager
 * has one `from=A, to=null` leave row and one `from=null, to=B` (A !== B) join row
 * (e.g. same-day reverse-ordered rows for 夜语/Honey or 1-day-delayed farewells for Seven7/NuBi)
 * into a single continuous `A -> B` directed `staff` edge.
 */
export function coalesceSplitStaffTransfers<T extends CoalescableStaffTransfer>(
  transfers: readonly T[],
  maxGapDays = 1,
): { transfers: T[]; coalescedCount: number } {
  const consumed = new Set<number>();
  const leavesByPlayer = new Map<string, number[]>();
  const joinsByPlayer = new Map<string, number[]>();

  transfers.forEach((tr, idx) => {
    if (tr.transferType !== "staff" || (tr.feeCny !== null && tr.feeCny !== undefined)) {
      return;
    }
    const isPureLeave = Boolean(tr.fromFranchiseId) && !tr.toFranchiseId && !tr.toExternalTeam;
    const isPureJoin = !tr.fromFranchiseId && !tr.fromExternalTeam && Boolean(tr.toFranchiseId);
    if (isPureLeave) {
      const list = leavesByPlayer.get(tr.playerId) ?? [];
      list.push(idx);
      leavesByPlayer.set(tr.playerId, list);
    } else if (isPureJoin) {
      const list = joinsByPlayer.get(tr.playerId) ?? [];
      list.push(idx);
      joinsByPlayer.set(tr.playerId, list);
    }
  });

  const mergedByJoinIndex = new Map<number, T>();
  let coalescedCount = 0;

  for (const [playerId, leaveIndices] of leavesByPlayer.entries()) {
    const joinIndices = joinsByPlayer.get(playerId);
    if (!joinIndices || joinIndices.length === 0) {
      continue;
    }
    for (const leaveIdx of leaveIndices) {
      if (consumed.has(leaveIdx)) {
        continue;
      }
      const leaveEv = transfers[leaveIdx];
      if (!leaveEv?.fromFranchiseId) {
        continue;
      }

      let bestJoinIdx: number | null = null;
      let bestDiff = Number.POSITIVE_INFINITY;

      for (const joinIdx of joinIndices) {
        if (consumed.has(joinIdx)) {
          continue;
        }
        const joinEv = transfers[joinIdx];
        if (!joinEv?.toFranchiseId || joinEv.toFranchiseId === leaveEv.fromFranchiseId) {
          continue;
        }
        const diff = isoDateDiffDays(leaveEv.transferDate, joinEv.transferDate);
        if (diff <= maxGapDays && diff < bestDiff) {
          bestDiff = diff;
          bestJoinIdx = joinIdx;
        }
      }

      if (bestJoinIdx !== null) {
        const joinEv = transfers[bestJoinIdx];
        if (!joinEv) {
          continue;
        }
        consumed.add(leaveIdx);
        consumed.add(bestJoinIdx);

        const combinedNotes = [joinEv.notes?.trim(), leaveEv.notes?.trim()]
          .filter((n): n is string => Boolean(n && n.length > 0))
          .filter((n, i, arr) => arr.indexOf(n) === i)
          .join(" · ");

        const sourceKeyHash = createHash("sha256")
          .update(
            `coalesced_staff|${playerId}|${leaveEv.fromFranchiseId}|${joinEv.toFranchiseId}|${joinEv.transferDate}`.toLowerCase(),
          )
          .digest("hex")
          .slice(0, 20);

        const merged: T = {
          ...joinEv,
          sourceKey: `tr_${sourceKeyHash}`,
          fromFranchiseId: leaveEv.fromFranchiseId,
          fromExternalTeam: null,
          roleFrom: leaveEv.roleFrom ?? joinEv.roleFrom ?? null,
          roleTo: joinEv.roleTo ?? leaveEv.roleTo ?? null,
          sourceUrl: joinEv.sourceUrl ?? leaveEv.sourceUrl ?? null,
          notes: combinedNotes.length > 0 ? combinedNotes : null,
        };
        mergedByJoinIndex.set(bestJoinIdx, merged);
        coalescedCount += 1;
      }
    }
  }

  const result: T[] = [];
  transfers.forEach((tr, idx) => {
    const merged = mergedByJoinIndex.get(idx);
    if (merged) {
      result.push(merged);
    } else if (!consumed.has(idx)) {
      result.push(tr);
    }
  });

  return { transfers: result, coalescedCount };
}

/**
 * Drops redundant pre-transfer farewell `release` rows (`from=A, to=null`) when the exact same
 * player has a confirmed `permanent` transfer starting from the SAME franchise `A` (`A -> B`)
 * within `maxGapDays` (default 15 days — e.g. selling club's farewell post 1–14 days before
 * the buying club's official welcome announcement for 98k, Princess, 北斋, 与扬, FlowerC).
 */
export function deduplicatePreTransferReleases<T extends CoalescableStaffTransfer>(
  transfers: readonly T[],
  maxGapDays = 15,
): { transfers: T[]; droppedCount: number } {
  const byPlayer = new Map<string, Array<{ idx: number; tr: T }>>();
  transfers.forEach((tr, idx) => {
    const list = byPlayer.get(tr.playerId) ?? [];
    list.push({ idx, tr });
    byPlayer.set(tr.playerId, list);
  });

  const droppedIndices = new Set<number>();

  for (const entries of byPlayer.values()) {
    entries.sort((a, b) => a.tr.transferDate.localeCompare(b.tr.transferDate));
    for (let i = 0; i < entries.length - 1; i += 1) {
      const curr = entries[i];
      const next = entries[i + 1];
      if (!curr || !next) {
        continue;
      }
      const isPureRelease =
        curr.tr.transferType === "release" &&
        Boolean(curr.tr.fromFranchiseId) &&
        !curr.tr.toFranchiseId &&
        !curr.tr.toExternalTeam &&
        (curr.tr.feeCny === null || curr.tr.feeCny === undefined);

      if (!isPureRelease) {
        continue;
      }
      if (
        next.tr.transferType === "permanent" &&
        next.tr.fromFranchiseId === curr.tr.fromFranchiseId &&
        next.tr.toFranchiseId &&
        next.tr.toFranchiseId !== curr.tr.fromFranchiseId
      ) {
        const diff = isoDateDiffDays(curr.tr.transferDate, next.tr.transferDate);
        if (diff <= maxGapDays) {
          droppedIndices.add(curr.idx);
        }
      }
    }
  }

  if (droppedIndices.size === 0) {
    return { transfers: [...transfers], droppedCount: 0 };
  }

  return {
    transfers: transfers.filter((_, idx) => !droppedIndices.has(idx)),
    droppedCount: droppedIndices.size,
  };
}
