/**
 * Plain-HTTP sweep of the official PEL scoreboard API.
 *
 * The scoreboard SPA (`tga.qq.com/permanent_hpjy/hpjy_scoreboard/official`) posts JSON to
 * `hpjy-op.tga.qq.com/league/hpjy/*` without any auth token or signature, and every payload lists
 * players as `{ uid, player_name, icon, club_name }`. The numeric uid is the join key that lets a
 * current-season 100x100 `res.hpjyesport.qq.com` thumbnail be re-served as the genuine 400x400
 * `game.gtimg.cn` match-center headshot, so this sweep is the widest domestic portrait source we have.
 *
 * Sweeping a season alone returns only its overall standings; the per-stage and per-schedule variants
 * each list a different roster slice, which is what recovers players who appeared in one stage only.
 *
 * Used by `refetch-hd-avatars.ts --phase=official`; run standalone to refresh the on-disk cache:
 *   npx tsx scripts/etl/fetch-gp-roster-api.ts [--seasons=2021..2026] [--save=path]
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ExtractedTencentPortrait,
  extractTencentPlayerPortraits,
  splitTencentClubPrefixedName,
} from "./fetch-cn-avatars.js";

const API_BASE = "https://hpjy-op.tga.qq.com/";
const APP_ORIGIN = "https://tga.qq.com";
const APP_REFERER = `${APP_ORIGIN}/permanent_hpjy/hpjy_scoreboard/official`;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 20_000;
/** Public esports data endpoint; stay well inside a polite browsing rate. */
const REQUEST_INTERVAL_MS = 260;
/** Six seasons x (standings + stages + daily slices + data ranks) stays far below this. */
const MAX_TOTAL_REQUESTS = 500;

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_CACHE_PATH = path.resolve(
  path.dirname(__filename),
  "..",
  ".cache",
  "gp-pel-roster-api.json",
);

export interface OfficialRosterEntry {
  uid: string;
  names: string[];
  clubHints: string[];
  seasonIds: string[];
}

export interface OfficialRosterSweep {
  fetchedAt: string;
  seasonIds: string[];
  requests: number;
  entries: OfficialRosterEntry[];
}

interface IndexItem {
  index_id?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** PEL only lists 2025/2026 in `season_list`, but the API still serves the earlier seasons. */
export function buildPelSeasonIds(lastYear: number): string[] {
  const ids: string[] = [];
  for (let year = 2021; year <= lastYear; year += 1) {
    ids.push(`${year}PEL_S1`, `${year}PEL_S2`);
  }
  return ids;
}

async function postJson(
  endpoint: string,
  body: Record<string, string | boolean>,
): Promise<unknown> {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json;charset=UTF-8",
      Origin: APP_ORIGIN,
      Referer: APP_REFERER,
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} on ${endpoint}`);
  return (await response.json()) as unknown;
}

/** Counts down the whole sweep and paces every request so the public API sees a normal browser. */
class RequestBudget {
  requests = 0;

  constructor(readonly limit: number) {}

  get remaining(): number {
    return Math.max(0, this.limit - this.requests);
  }

  async post(endpoint: string, body: Record<string, string>): Promise<unknown> {
    if (!this.remaining) return null;
    this.requests += 1;
    const result = await postJson(endpoint, body);
    await new Promise((resolve) => setTimeout(resolve, REQUEST_INTERVAL_MS));
    return result;
  }
}

/** Roster rows carry `uid` even in seasons whose payload omits the `icon` field entirely. */
interface OfficialRosterRow {
  uid?: string | number;
  player_name?: string;
  real_name?: string;
  sPlayerName?: string;
  sRealName?: string;
}

interface OfficialRosterClub {
  club_name?: string;
  team_name?: string;
  club?: string;
  player_list?: OfficialRosterRow[];
  members?: OfficialRosterRow[];
}

function uidKey(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  return /^\d{6,10}$/.test(raw) ? raw : null;
}

/** Portrait candidates are keyed by the uid inside their CDN filename. */
function uidOf(portrait: ExtractedTencentPortrait): string | null {
  return uidKey(portrait.imageUrl.match(/(\d{6,10})\.\w{3,4}$/)?.[1]);
}

class RosterAccumulator {
  private readonly byUid = new Map<string, OfficialRosterEntry>();

  add(
    uid: string | null,
    names: readonly string[],
    clubHint: string | null,
    seasonId: string,
  ): void {
    if (!uid) return;
    const entry = this.byUid.get(uid) ?? { uid, names: [], clubHints: [], seasonIds: [] };
    for (const name of names) {
      if (name && !entry.names.includes(name)) entry.names.push(name);
    }
    if (clubHint && !entry.clubHints.includes(clubHint)) entry.clubHints.push(clubHint);
    if (!entry.seasonIds.includes(seasonId)) entry.seasonIds.push(seasonId);
    this.byUid.set(uid, entry);
  }

  /** `score_list` is a club-per-entry standings array; each club carries its own player rows. */
  addClubs(clubs: readonly OfficialRosterClub[], seasonId: string): void {
    for (const club of clubs) {
      const clubHint = club.club_name ?? club.team_name ?? club.club ?? null;
      for (const row of club.player_list ?? club.members ?? []) {
        const declared = [row.player_name, row.sPlayerName, row.real_name, row.sRealName].filter(
          (n): n is string => typeof n === "string" && n.length > 0,
        );
        // Rows arrive as `北京WBG・珊志`; the bare handle is what matches a snapshot alias.
        const names = declared.flatMap((n) => {
          const split = splitTencentClubPrefixedName(n);
          return split.handle && split.handle !== n ? [n, split.handle] : [n];
        });
        this.add(uidKey(row.uid), names, clubHint, seasonId);
      }
    }
  }

  addPortraits(portraits: readonly ExtractedTencentPortrait[], seasonId: string): void {
    for (const portrait of portraits) {
      this.add(uidOf(portrait), portrait.names, portrait.clubHint, seasonId);
    }
  }

  get size(): number {
    return this.byUid.size;
  }

  toSortedEntries(): OfficialRosterEntry[] {
    return [...this.byUid.values()].sort((a, b) => a.uid.localeCompare(b.uid));
  }
}

/** Testable entry point for the payload shape assumptions, with no network access involved. */
export function extractRosterEntries(payload: unknown, seasonId: string): OfficialRosterEntry[] {
  const accumulator = new RosterAccumulator();
  collect(payload, accumulator, seasonId);
  return accumulator.toSortedEntries();
}

function indexIds(value: unknown): string[] {
  return asArray<IndexItem>(value)
    .map((item) => item?.index_id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/**
 * Rows are authoritative (`uid` + `player_name` even when the season omits portraits), while the
 * recursive image extractor adds any name that only appears next to a portrait URL.
 */
function collect(payload: unknown, accumulator: RosterAccumulator, seasonId: string): void {
  const record = asRecord(payload);
  const data = asRecord(record.data);
  const clubs = [
    ...asArray<OfficialRosterClub>(data.score_list),
    ...asArray<OfficialRosterClub>(record.score_list),
  ];
  const looseRows = [
    ...asArray<OfficialRosterRow>(data.item_list),
    ...asArray<OfficialRosterRow>(record.item_list),
    ...asArray<OfficialRosterRow>(data.player_list),
  ];
  accumulator.addClubs(clubs, seasonId);
  if (looseRows.length > 0) accumulator.addClubs([{ player_list: looseRows }], seasonId);
  accumulator.addPortraits(extractTencentPlayerPortraits(record), seasonId);
}

/**
 * Walks one season's selector tree (season -> stages -> schedules -> player data ranks) and merges
 * every roster slice. The API ignores unknown ids rather than erroring, so the sweep just accumulates
 * what it can see, and `budget` keeps the whole pass inside a polite request count.
 */
async function sweepSeason(
  seasonId: string,
  accumulator: RosterAccumulator,
  budget: RequestBudget,
  onProgress: (label: string) => void,
): Promise<void> {
  const root = await budget.post("league/hpjy/getHpjyScoreRankList", { season_id: seasonId });
  collect(root, accumulator, seasonId);
  const data = asRecord(asRecord(root).data);
  onProgress(`${seasonId} 总榜 -> ${accumulator.size} uid`);

  for (const stageId of indexIds(data.league_stage_list)) {
    if (!budget.remaining) return;
    const stage = await budget.post("league/hpjy/getHpjyScoreRankList", {
      season_id: seasonId,
      league_stage_id: stageId,
    });
    collect(stage, accumulator, seasonId);
    const stageData = asRecord(asRecord(stage).data);

    for (const scheduleId of indexIds(stageData.league_schedule_list)) {
      if (!budget.remaining) return;
      const scheduled = await budget.post("league/hpjy/getHpjyScoreRankList", {
        season_id: seasonId,
        league_stage_id: stageId,
        schedule_id: scheduleId,
      });
      collect(scheduled, accumulator, seasonId);
    }
    // The data-rank payload lists every ranked player, including ones benched out of the standings.
    const ranked = await budget.post("league/hpjy/getHpjyDataRankList", {
      season_id: seasonId,
      rank_type_id: "player",
      league_stage_id: stageId,
    });
    collect(ranked, accumulator, seasonId);
    onProgress(`${seasonId} ${stageId} -> ${accumulator.size} uid`);
  }
}

export async function sweepOfficialRosters(options?: {
  seasonIds?: string[];
  onProgress?: (label: string) => void;
  sleepMs?: number;
  maxRequests?: number;
}): Promise<OfficialRosterSweep> {
  const seasonIds = options?.seasonIds ?? buildPelSeasonIds(new Date().getFullYear());
  const accumulator = new RosterAccumulator();
  const budget = new RequestBudget(options?.maxRequests ?? MAX_TOTAL_REQUESTS);
  const onProgress = options?.onProgress ?? (() => {});
  for (const seasonId of seasonIds) {
    if (!budget.remaining) {
      onProgress(`已达 ${budget.limit} 次请求上限，剩余赛季跳过`);
      break;
    }
    try {
      await sweepSeason(seasonId, accumulator, budget, onProgress);
    } catch (err) {
      onProgress(`${seasonId} 失败：${err instanceof Error ? err.message : err}`);
    }
    await new Promise((resolve) => setTimeout(resolve, options?.sleepMs ?? REQUEST_INTERVAL_MS));
  }
  return {
    fetchedAt: new Date().toISOString(),
    seasonIds,
    requests: budget.requests,
    entries: accumulator.toSortedEntries(),
  };
}

export async function loadOfficialRosterSweep(
  cachePath = DEFAULT_CACHE_PATH,
): Promise<OfficialRosterSweep | null> {
  try {
    return JSON.parse(await readFile(cachePath, "utf-8")) as OfficialRosterSweep;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const read = (name: string): string | undefined =>
    args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const cachePath = read("save") ?? DEFAULT_CACHE_PATH;
  const seasonIds = read("seasons")
    ?.split(",")
    .map((s) => s.trim());
  const sweep = await sweepOfficialRosters({
    seasonIds,
    onProgress: (label) => console.log(`[gp-roster] ${label}`),
  });
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(sweep), "utf-8");
  console.log(
    `[gp-roster] ${sweep.requests} 次请求，${sweep.entries.length} 个官方 uid -> ${cachePath}`,
  );
}

const isMainModule =
  !!process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  main().catch((err: unknown) => {
    console.error("[gp-roster] 失败:", err);
    process.exitCode = 1;
  });
}
