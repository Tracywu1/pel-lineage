import { createHash } from "node:crypto";
import { access, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeDb,
  db,
  esportsDocs,
  franchises,
  type NewEsportsDoc,
  type NewFranchise,
  type NewPlayer,
  type NewPlayerAlias,
  type NewSeasonRoster,
  type NewTeamIdentity,
  type NewTransfer,
  playerAliases,
  players,
  seasonRosters,
  segmentZhText,
  teamIdentities,
  transfers,
} from "@pel/db";
import {
  compareSeasonCodes,
  formatFeeCnyWan,
  formatSeasonLabel,
  formatTransferTypeLabel,
  isOfficialPelSeasonCode,
  OFFICIAL_PEL_SEASON_BY_CODE,
  OFFICIAL_PEL_SEASONS,
  type OfficialPelSeasonCode,
  type PlayerAliasType,
  type PlayerStatus,
} from "@pel/shared";
import { config as loadEnv } from "dotenv";
import { count, notInArray, sql } from "drizzle-orm";
import { applyCommunityFeesToTransfers, loadAndValidateCommunityFees } from "./community-fees.js";
import {
  buildBoundedSeasonRosters,
  coalesceSplitStaffTransfers,
  deduplicatePreTransferReleases,
  normalizePlayerKey,
  type PlayerRecord,
  PlayerRegistry,
  reconcilePlayerStatusesAndDebutTypes,
  type TournamentRosterInput,
} from "./data-hygiene.js";
import { resolveLocalTeamLogoUrl } from "./fetch-team-logos.js";
import { generateAllTeamLogos } from "./generate-team-logos.js";
import {
  extractMonthlyTransferPagesFromNavbox,
  type FetchedWikiPage,
  LiquipediaEtlClient,
  OFFICIAL_PEL_TOURNAMENT_PAGES,
} from "./liquipedia-client.js";
import { createFranchiseMatcher, PEL_FRANCHISES } from "./pel-franchises.js";
import { applyTransferOverrides, loadTransferOverrides } from "./transfer-overrides.js";
import {
  type ParsedChampionship,
  type ParsedOrganizationMember,
  type ParsedPlayerInfobox,
  type ParsedSquadMember,
  type ParsedTimelineDoc,
  type ParsedTimelineFeeTransfer,
  type ParsedTransferEvent,
  parsePlayerInfobox,
  parsePlayerPageFees,
  parseTeamPage,
  parseTournamentPageRosters,
  parseTransferRows,
} from "./wikitext-parser.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const CACHE_DIR = path.join(REPO_ROOT, "scripts", ".cache");
const REPORT_PATH = path.join(REPO_ROOT, "scripts", "ingest-report.md");
const AUDIT_REPORT_PATH = path.join(REPO_ROOT, "scripts", "data-audit.md");
const MANUAL_ALIASES_PATH = path.join(__dirname, "manual-aliases.json");
const COMMUNITY_FEES_PATH = path.join(__dirname, "community-fees.json");
const TRANSFER_OVERRIDES_PATH = path.join(__dirname, "transfer-overrides.json");

loadEnv({ path: path.join(REPO_ROOT, ".env") });

const TARGET_YEARS = new Set(["2021", "2022", "2023", "2024", "2025", "2026"]);
const TARGET_MONTHS = new Set([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]);
const MONTH_ORDER: Record<string, number> = {
  January: 1,
  February: 2,
  March: 3,
  April: 4,
  May: 5,
  June: 6,
  July: 7,
  August: 8,
  September: 9,
  October: 10,
  November: 11,
  December: 12,
};

const TOP_BID_MIN_FEE_CNY = 1_000_000;
const FEE_MATCH_WINDOW_DAYS = 14;
const UPSERT_CHUNK_SIZE = 200;
const AVATAR_EXTS = [".png", ".jpg", ".jpeg", ".webp"] as const;

const PRIORITY_AUDIT_STARS = [
  "Paraboy",
  "Suk",
  "诚c",
  "Order",
  "顾居居",
  "FlowerC",
  "Qzz",
] as const;

interface ManualAliasEntry {
  liquipediaSlug: string;
  canonicalRedirects?: string[];
  aliases: Array<{ alias: string; aliasType: PlayerAliasType }>;
}

function makeDeterministicTransferKey(parts: string[]): string {
  const joined = parts.join("|").toLowerCase();
  const hash = createHash("sha256").update(joined).digest("hex").slice(0, 20);
  return `tr_${hash}`;
}

function dateDiffDays(isoA: string, isoB: string): number {
  const msA = Date.parse(`${isoA}T00:00:00Z`);
  const msB = Date.parse(`${isoB}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.abs(Math.round((msA - msB) / 86_400_000));
}

function parseCliArgs(argv: readonly string[]): {
  forceRefresh: boolean;
  limitMonths: number | null;
} {
  let forceRefresh = false;
  let limitMonths: number | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--refresh") {
      forceRefresh = true;
    } else if (arg.startsWith("--limit-months=")) {
      const val = Number.parseInt(arg.slice("--limit-months=".length), 10);
      if (!Number.isNaN(val) && val > 0) {
        limitMonths = val;
      }
    } else if (arg === "--limit-months") {
      const next = argv[i + 1];
      const val = next ? Number.parseInt(next, 10) : Number.NaN;
      if (!Number.isNaN(val) && val > 0) {
        limitMonths = val;
        i += 1;
      }
    }
  }

  return { forceRefresh, limitMonths };
}

function selectTargetMonthlyPages(
  allMonthlyPages: readonly string[],
  limitMonths: number | null,
): string[] {
  const filtered = allMonthlyPages
    .filter((title) => {
      const match = title.match(/^Player Transfers\/(\d{4})\/([A-Za-z]+)$/);
      if (!match?.[1] || !match[2]) {
        return false;
      }
      return TARGET_YEARS.has(match[1]) && TARGET_MONTHS.has(match[2]);
    })
    .sort((a, b) => {
      const ma = a.match(/^Player Transfers\/(\d{4})\/([A-Za-z]+)$/);
      const mb = b.match(/^Player Transfers\/(\d{4})\/([A-Za-z]+)$/);
      const ya = Number(ma?.[1] ?? 0);
      const yb = Number(mb?.[1] ?? 0);
      if (ya !== yb) {
        return ya - yb;
      }
      return (MONTH_ORDER[ma?.[2] ?? ""] ?? 0) - (MONTH_ORDER[mb?.[2] ?? ""] ?? 0);
    });

  if (limitMonths !== null) {
    return filtered.slice(-limitMonths);
  }
  return filtered;
}

async function loadManualAliases(): Promise<ManualAliasEntry[]> {
  try {
    const raw = await readFile(MANUAL_ALIASES_PATH, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed as ManualAliasEntry[];
  } catch {
    return [];
  }
}

async function resolveLocalPlayerAvatarUrl(playerId: string): Promise<string | null> {
  const avatarsDir = path.join(REPO_ROOT, "apps", "web", "public", "avatars", "players");
  for (const ext of AVATAR_EXTS) {
    const candidate = path.join(avatarsDir, `${playerId}${ext}`);
    try {
      await access(candidate);
      return `/avatars/players/${playerId}${ext}`;
    } catch {
      // not found
    }
  }
  return null;
}

async function loadCachedPlayerInfoboxes(): Promise<{
  redirects: Array<{ from: string; to: string }>;
  infoboxes: ParsedPlayerInfobox[];
  wikitextByCanonicalTitle: Map<string, string>;
}> {
  const rawRedirects: Array<{ from: string; to: string }> = [];
  const infoboxByTitle = new Map<string, ParsedPlayerInfobox>();
  const wikitextByCanonicalTitle = new Map<string, string>();
  const teamPageNorms = new Set(PEL_FRANCHISES.map((f) => normalizePlayerKey(f.liquipediaPage)));

  let files: string[];
  try {
    files = await readdir(CACHE_DIR);
  } catch {
    return { redirects: [], infoboxes: [], wikitextByCanonicalTitle };
  }

  for (const filename of files) {
    if (!filename.startsWith("page_") || filename.startsWith("page_player_transfers")) {
      continue;
    }
    try {
      const raw = await readFile(path.join(CACHE_DIR, filename), "utf-8");
      const parsed = JSON.parse(raw) as {
        query?: {
          redirects?: Array<{ from: string; to: string }>;
          pages?: Array<{
            title?: string;
            missing?: boolean;
            revisions?: Array<{ slots?: { main?: { content?: string } } }>;
          }>;
        };
      };
      const page = parsed.query?.pages?.[0];

      // Always collect non-team MediaWiki redirects even when a 2-hop redirect leaf was marked missing
      // (e.g. `青稚 -> Qz` chained with `Qz -> Qzz`!)
      for (const redir of parsed.query?.redirects ?? []) {
        if (
          redir.from &&
          redir.to &&
          !teamPageNorms.has(normalizePlayerKey(redir.from)) &&
          !teamPageNorms.has(normalizePlayerKey(redir.to))
        ) {
          rawRedirects.push({ from: redir.from, to: redir.to });
        }
      }

      if (!page || page.missing || !page.title) {
        continue;
      }
      const wikitext = page.revisions?.[0]?.slots?.main?.content ?? "";
      if (wikitext.length === 0) {
        continue;
      }
      const infobox = parsePlayerInfobox(wikitext, page.title);
      if (!infobox) {
        continue;
      }
      wikitextByCanonicalTitle.set(page.title, wikitext);
      if (!infoboxByTitle.has(page.title)) {
        infoboxByTitle.set(page.title, infobox);
      }
    } catch {
      // ignore malformed cache entry
    }
  }

  const PEL_ELIGIBLE_COUNTRIES = new Set([
    "china",
    "taiwan",
    "hong kong",
    "macau",
    "malaysia",
    "singapore",
    "mongolia",
    "south korea",
    "thailand",
  ]);

  // Filter out accidental cross-region or cross-person MediaWiki redirects
  // (`Tony -> TonyK` Thai non-PEL player; `星辰 -> XingChen` collides JDG assistant coach `星辰` with ACT player `星尘`).
  const BLOCKED_REDIRECT_SOURCES = new Set(["tony", "星辰"]);
  const filteredRedirects = rawRedirects.filter((redir) => {
    const fromNorm = normalizePlayerKey(redir.from);
    if (BLOCKED_REDIRECT_SOURCES.has(fromNorm)) {
      return false;
    }
    const targetBox = infoboxByTitle.get(redir.to);
    if (targetBox?.country) {
      const cLower = targetBox.country.toLowerCase();
      if (!PEL_ELIGIBLE_COUNTRIES.has(cLower)) {
        return false;
      }
    }
    return true;
  });

  // Also infer unambiguous localId -> canonicalTitle redirects (e.g. `青稚 -> Qzz`)
  // ONLY when a localId is claimed by exactly 1 player Infobox and does not collide with another player's title/id
  const infoboxes = [...infoboxByTitle.values()];
  const aliasClaimants = new Map<string, Set<string>>();
  const addClaimant = (rawKey: string | null, canonicalTitle: string): void => {
    if (!rawKey) return;
    const norm = normalizePlayerKey(rawKey);
    if (norm.length === 0) return;
    const set = aliasClaimants.get(norm) ?? new Set<string>();
    set.add(canonicalTitle);
    aliasClaimants.set(norm, set);
  };
  for (const box of infoboxes) {
    addClaimant(box.canonicalTitle, box.canonicalTitle);
    addClaimant(box.id, box.canonicalTitle);
    addClaimant(box.localId, box.canonicalTitle);
  }
  for (const box of infoboxes) {
    // Never auto-redirect a bare localId to a disambiguated title (e.g. `Tian (Huang Yi)`),
    // because Liquipedia only adds parenthetical disambiguators when multiple real people share that name!
    if (box.localId && !box.canonicalTitle.includes("(")) {
      const norm = normalizePlayerKey(box.localId);
      const claimants = aliasClaimants.get(norm);
      if (claimants && claimants.size === 1) {
        filteredRedirects.push({ from: box.localId, to: box.canonicalTitle });
      }
    }
  }

  return {
    redirects: filteredRedirects,
    infoboxes,
    wikitextByCanonicalTitle,
  };
}

async function readCachedPlayerWikitext(title: string): Promise<string | null> {
  const normalized = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  const hash = createHash("sha256").update(title).digest("hex").slice(0, 10);
  const cacheFile = path.join(CACHE_DIR, `page_${normalized || "item"}_${hash}.json`);
  try {
    const raw = await readFile(cacheFile, "utf-8");
    const parsed = JSON.parse(raw) as {
      query?: {
        pages?: Array<{
          missing?: boolean;
          revisions?: Array<{ slots?: { main?: { content?: string } } }>;
        }>;
      };
    };
    const page = parsed.query?.pages?.[0];
    if (!page || page.missing) {
      return null;
    }
    return page.revisions?.[0]?.slots?.main?.content ?? null;
  } catch {
    return null;
  }
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function buildIngestReport(params: {
  generatedAt: string;
  networkRequests: number;
  cacheHits: number;
  teamPagesFetched: number;
  teamPagesMissing: string[];
  monthlyPagesFetched: number;
  totalTransferRowsScanned: number;
  playerPageFeesExtracted: number;
  communityFeesApplied: number;
  counts: {
    franchises: number;
    teamIdentities: number;
    players: number;
    playerAliases: number;
    transfers: number;
    transfersWithFee: number;
    officialFeeTransfers: number;
    communityFeeTransfers: number;
    topBidTransfers: number;
    seasonRosters: number;
    esportsDocs: number;
  };
  topBidsPreview: Array<{
    transferDate: string;
    seasonCode: string;
    playerHandle: string;
    toFranchiseCode: string;
    feeCny: number | null;
    feeSource: string;
  }>;
  unmatchedTop15: Array<{ rawTeam: string; count: number }>;
}): string {
  const lines: string[] = [];
  lines.push("# PEL Lineage Liquipedia ETL 入库汇总报告");
  lines.push("");
  lines.push(`- **生成时间**：\`${params.generatedAt}\``);
  lines.push(
    `- **拉取统计**：本次网络请求 \`${params.networkRequests}\` 次，缓存命中 \`${params.cacheHits}\` 次`,
  );
  lines.push(
    `- **覆盖范围**：精确 \`14\` 个官方 PEL 赛季（2021 S1 — 2026 夏），PEL 战队页 \`${params.teamPagesFetched}\` 页（缺失 \`${params.teamPagesMissing.length}\` 页），月度转会页 \`${params.monthlyPagesFetched}\` 页（共扫描 \`${params.totalTransferRowsScanned}\` 条 \`{{Transfer Row}}\`）`,
  );
  lines.push(
    `- **转会费补充管道**：选手页官方补抓 \`${params.playerPageFeesExtracted}\` 条，\`community-fees.json\` 媒报回填 \`${params.communityFeesApplied}\` 条`,
  );
  if (params.teamPagesMissing.length > 0) {
    lines.push(`- **缺失战队页**：${params.teamPagesMissing.map((t) => `\`${t}\``).join(", ")}`);
  }
  lines.push("");
  lines.push("## 1. 数据库 7 张核心表入库统计");
  lines.push("");
  lines.push("| 数据表 | 语义说明 | 行数 |");
  lines.push("| :--- | :--- | :---: |");
  lines.push(`| \`franchises\` | PEL 俱乐部席位实体 | ${params.counts.franchises} |`);
  lines.push(
    `| \`team_identities\` | 赛季身份、主场城市标签与夺冠标记 | ${params.counts.teamIdentities} |`,
  );
  lines.push(`| \`players\` | 选手/教练/经理实体 | ${params.counts.players} |`);
  lines.push(`| \`player_aliases\` | 多别名消歧索引 | ${params.counts.playerAliases} |`);
  lines.push(`| \`transfers\` | 有向转会与状态变更边 | ${params.counts.transfers} |`);
  lines.push(
    `| \`season_rosters\` | 赛季大名单快照（队友共事图） | ${params.counts.seasonRosters} |`,
  );
  lines.push(`| \`esports_docs\` | 中文预分词 RAG 语料 | ${params.counts.esportsDocs} |`);
  lines.push("");
  lines.push("## 2. 转会费回填与标王统计");
  lines.push("");
  lines.push(
    `- **含真实转会费记录数（\`fee_cny IS NOT NULL\`）**：\`${params.counts.transfersWithFee}\`（官方 \`${params.counts.officialFeeTransfers}\` / 媒报 \`${params.counts.communityFeeTransfers}\`）`,
  );
  lines.push(
    `- **自动标记标王记录数（\`is_top_bid = true\`）**：\`${params.counts.topBidTransfers}\``,
  );
  lines.push("");
  if (params.topBidsPreview.length > 0) {
    lines.push("| 日期 | 赛季 | 选手 | 目的俱乐部 | 转会费 | 来源 |");
    lines.push("| :--- | :--- | :--- | :---: | :---: | :---: |");
    for (const bid of params.topBidsPreview) {
      lines.push(
        `| ${bid.transferDate} | ${formatSeasonLabel(bid.seasonCode)} | ${bid.playerHandle} | ${bid.toFranchiseCode} | ${formatFeeCnyWan(bid.feeCny) ?? "未公开（认证标王）"} | \`${bid.feeSource}\` |`,
      );
    }
    lines.push("");
  }

  lines.push("## 3. 未匹配异常战队缩写 Top 15（出现在 PEL 关联转会行中）");
  lines.push("");
  if (params.unmatchedTop15.length === 0) {
    lines.push("_无未匹配的 PEL 关联战队缩写。_");
  } else {
    lines.push("| 排名 | 原始缩写/名称 | 出现次数 |");
    lines.push("| :---: | :--- | :---: |");
    params.unmatchedTop15.forEach((item, idx) => {
      lines.push(`| ${idx + 1} | \`${item.rawTeam}\` | ${item.count} |`);
    });
  }
  lines.push("");
  return `${lines.join("\n").trim()}\n`;
}

async function generateDataAuditReport(params: {
  generatedAt: string;
  franchiseById: ReadonlyMap<string, (typeof PEL_FRANCHISES)[number]>;
}): Promise<void> {
  const [transferSeasonRows, rosterSeasonRows, allPlayers, allTransfers, allRosters] =
    await Promise.all([
      db.execute<{ season_code: string; cnt: string }>(sql`
      SELECT season_code, COUNT(*)::text AS cnt
      FROM transfers
      GROUP BY season_code
    `),
      db.execute<{ season_code: string; cnt: string }>(sql`
      SELECT season_code, COUNT(*)::text AS cnt
      FROM season_rosters
      GROUP BY season_code
    `),
      db.select().from(players),
      db.select().from(transfers),
      db.select().from(seasonRosters),
    ]);

  const transferSeasons = transferSeasonRows.rows
    .map((r) => ({ code: r.season_code, count: Number(r.cnt) }))
    .sort((a, b) => compareSeasonCodes(a.code, b.code));
  const rosterSeasons = rosterSeasonRows.rows
    .map((r) => ({ code: r.season_code, count: Number(r.cnt) }))
    .sort((a, b) => compareSeasonCodes(a.code, b.code));

  const distinctAllSeasons = new Set<string>([
    ...transferSeasons.map((s) => s.code),
    ...rosterSeasons.map((s) => s.code),
  ]);
  const ghostSeasons = [...distinctAllSeasons].filter((code) => !isOfficialPelSeasonCode(code));

  // Case-insensitive duplicate handle check (ignoring distinct disambiguated homonyms like `Ydd (Liu Bo)` vs `YDD (Tan Lang)`)
  const handleBuckets = new Map<string, Array<{ id: string; handle: string; slug: string }>>();
  for (const p of allPlayers) {
    const key = normalizePlayerKey(p.currentHandle);
    const list = handleBuckets.get(key) ?? [];
    list.push({ id: p.id, handle: p.currentHandle, slug: p.liquipediaSlug });
    handleBuckets.set(key, list);
  }
  const duplicateHandleGroups = [...handleBuckets.entries()].filter(([, list]) => {
    if (list.length <= 1) {
      return false;
    }
    const bareItems = list.filter((item) => !item.slug.includes("("));
    return bareItems.length > 1;
  });

  // Max shared seasons count across player-role rosters (strictly counting distinct seasons)
  const playerById = new Map(allPlayers.map((p) => [p.id, p]));
  const groupMembers = new Map<
    string,
    { seasonCode: string; franchiseId: string; playerIds: string[] }
  >();
  for (const row of allRosters) {
    if (row.role !== "player") {
      continue;
    }
    const key = `${row.franchiseId}::${row.seasonCode}`;
    let g = groupMembers.get(key);
    if (!g) {
      g = { seasonCode: row.seasonCode, franchiseId: row.franchiseId, playerIds: [] };
      groupMembers.set(key, g);
    }
    g.playerIds.push(row.playerId);
  }

  const pairSeasons = new Map<string, Set<string>>();
  const teammateCounts = new Map<string, Set<string>>();
  for (const group of groupMembers.values()) {
    const ids = [...new Set(group.playerIds)].sort();
    for (let i = 0; i < ids.length; i += 1) {
      const a = ids[i];
      if (!a) continue;
      for (let j = i + 1; j < ids.length; j += 1) {
        const b = ids[j];
        if (!b) continue;
        const pairKey = `${a}__${b}`;
        let set = pairSeasons.get(pairKey);
        if (!set) {
          set = new Set<string>();
          pairSeasons.set(pairKey, set);
        }
        set.add(group.seasonCode);

        const ta = teammateCounts.get(a) ?? new Set<string>();
        ta.add(b);
        teammateCounts.set(a, ta);

        const tb = teammateCounts.get(b) ?? new Set<string>();
        tb.add(a);
        teammateCounts.set(b, tb);
      }
    }
  }

  const topPairs = [...pairSeasons.entries()]
    .map(([pairKey, seasons]) => {
      const [p1 = "", p2 = ""] = pairKey.split("__");
      return {
        p1Handle: playerById.get(p1)?.currentHandle ?? p1,
        p2Handle: playerById.get(p2)?.currentHandle ?? p2,
        sharedSeasonsCount: seasons.size,
      };
    })
    .sort((a, b) => b.sharedSeasonsCount - a.sharedSeasonsCount)
    .slice(0, 10);
  const maxSharedSeasons = topPairs[0]?.sharedSeasonsCount ?? 0;

  // Same-player same-season multi-franchise list
  const playerSeasonClubs = new Map<string, Set<string>>();
  for (const row of allRosters) {
    const key = `${row.playerId}::${row.seasonCode}`;
    const set = playerSeasonClubs.get(key) ?? new Set<string>();
    set.add(row.franchiseId);
    playerSeasonClubs.set(key, set);
  }
  const multiClubAnomalies: Array<{
    playerHandle: string;
    seasonCode: string;
    clubs: string[];
  }> = [];
  for (const [key, clubs] of playerSeasonClubs.entries()) {
    if (clubs.size > 1) {
      const [playerId = "", seasonCode = ""] = key.split("::");
      multiClubAnomalies.push({
        playerHandle: playerById.get(playerId)?.currentHandle ?? playerId,
        seasonCode,
        clubs: [...clubs].map((id) => params.franchiseById.get(id)?.canonicalCode ?? id).sort(),
      });
    }
  }
  multiClubAnomalies.sort((a, b) => {
    const cmp = compareSeasonCodes(b.seasonCode, a.seasonCode);
    return cmp !== 0 ? cmp : a.playerHandle.localeCompare(b.playerHandle);
  });

  // Top 15 star players audit table (always includes PRIORITY_AUDIT_STARS first)
  const transfersByPlayer = new Map<string, typeof allTransfers>();
  for (const tr of allTransfers) {
    const list = transfersByPlayer.get(tr.playerId) ?? [];
    list.push(tr);
    transfersByPlayer.set(tr.playerId, list);
  }
  for (const list of transfersByPlayer.values()) {
    list.sort((a, b) => a.transferDate.localeCompare(b.transferDate));
  }

  const chosenStarIds: string[] = [];
  const chosenSet = new Set<string>();
  for (const starHandle of PRIORITY_AUDIT_STARS) {
    const norm = normalizePlayerKey(starHandle);
    const match = allPlayers.find(
      (p) =>
        normalizePlayerKey(p.currentHandle) === norm ||
        normalizePlayerKey(p.liquipediaSlug) === norm,
    );
    if (match && !chosenSet.has(match.id)) {
      chosenSet.add(match.id);
      chosenStarIds.push(match.id);
    }
  }

  const rankedCandidates = [...allPlayers]
    .filter((p) => !chosenSet.has(p.id))
    .map((p) => {
      const trs = transfersByPlayer.get(p.id) ?? [];
      const maxFee = trs.reduce((m, t) => Math.max(m, t.feeCny ?? 0), 0);
      const topBidCount = trs.filter((t) => t.isTopBid).length;
      const mates = teammateCounts.get(p.id)?.size ?? 0;
      const score =
        topBidCount * 1000 + Math.round(maxFee / 100_000) * 10 + trs.length * 15 + mates * 5;
      return { player: p, score };
    })
    .sort((a, b) => b.score - a.score);

  for (const cand of rankedCandidates) {
    if (chosenStarIds.length >= 15) {
      break;
    }
    chosenStarIds.push(cand.player.id);
  }

  // Orphan player check: every canonical player/staff row must participate in at least one 2021-2026 transfer or season roster
  const referencedInDb = new Set<string>([
    ...allTransfers.map((t) => t.playerId),
    ...allRosters.map((r) => r.playerId),
  ]);
  const orphanPlayers = allPlayers.filter((p) => !referencedInDb.has(p.id));

  // Transfer chain continuity check: consecutive moves of the same person should not contradict
  // (e.g. arriving at club A then leaving club B without an intervening release/retire/loan).
  const chainBreaks: Array<{
    handle: string;
    prevDate: string;
    prevTo: string;
    nextDate: string;
    nextFrom: string;
  }> = [];
  for (const [pid, list] of transfersByPlayer.entries()) {
    const sorted = [...list].sort((a, b) =>
      a.transferDate !== b.transferDate
        ? a.transferDate.localeCompare(b.transferDate)
        : a.id - b.id,
    );
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (!prev || !curr) continue;
      const isBrokenLoanSelfLoop =
        prev.transferType === "loan" &&
        curr.transferType === "status_change" &&
        prev.toFranchiseId !== curr.fromFranchiseId;

      if (
        prev.toFranchiseId &&
        curr.fromFranchiseId &&
        prev.toFranchiseId !== curr.fromFranchiseId &&
        prev.transferType !== "release" &&
        prev.transferType !== "retire" &&
        (prev.transferType !== "loan" || isBrokenLoanSelfLoop)
      ) {
        chainBreaks.push({
          handle: playerById.get(pid)?.currentHandle ?? pid,
          prevDate: prev.transferDate,
          prevTo: prev.toFranchiseId,
          nextDate: curr.transferDate,
          nextFrom: curr.fromFranchiseId,
        });
      }
    }
  }

  const nonIsoNationalities = allPlayers.filter((p) => !/^[a-z]{2}$/.test(p.nationality));
  const isDirtySourceUrl = (url: string | null): boolean => {
    if (!url) return false;
    return (
      !/^https?:\/\//i.test(url) ||
      /\s/.test(url) ||
      /[?.,;)}\]]$/.test(url) ||
      /^https?:\/\/www\.weibo\.com\//i.test(url) ||
      /^https?:\/\/(www\.|m\.)?weibo\.(com|cn)\/u\/\d+\/?$/i.test(url) ||
      /^https?:\/\/weibo\.com\/\d{6,12}\/[A-Za-z0-9]+\?/i.test(url) ||
      /(?:share|mapp)\.api\.weibo\.cn/i.test(url)
    );
  };
  const dirtySourceUrls = allTransfers.filter((t) => isDirtySourceUrl(t.sourceUrl));

  const seasonPass = distinctAllSeasons.size <= 14 && ghostSeasons.length === 0;
  const dupPass = duplicateHandleGroups.length === 0;
  const maxSharedPass = maxSharedSeasons <= 14;
  const orphanPass = orphanPlayers.length === 0;
  const chainPass = chainBreaks.length === 0;
  const natPass = nonIsoNationalities.length === 0;
  const urlPass = dirtySourceUrls.length === 0;

  const lines: string[] = [
    "# PEL Lineage 自动化数据质量体检报告（Data Audit）",
    "",
    `- **生成时间**：\`${params.generatedAt}\``,
    `- **总体体检结论**：${seasonPass && dupPass && maxSharedPass && orphanPass && chainPass && natPass && urlPass ? "✅ ALL CHECKS PASSED" : "❌ ANOMALIES DETECTED"}`,
    "",
    "## 1. 核心数据红线自动校验",
    "",
    "| 校验项 | 预期红线 | 实测结果 | 状态 |",
    "| :--- | :---: | :---: | :---: |",
    `| 官方赛季总数（\`transfers\` ∪ \`season_rosters\`） | \`<= 14\` 且零幽灵赛季 | \`${distinctAllSeasons.size}\` 赛季（幽灵赛季 \`${ghostSeasons.length}\`） | ${seasonPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 疑似大小写/空白重复选手数 | \`0\` | \`${duplicateHandleGroups.length}\` | ${dupPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 孤立人员数（0 转会且 0 大名单） | \`0\` | \`${orphanPlayers.length}\` | ${orphanPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 转会链条断裂数（前笔去向 ≠ 下笔来源） | \`0\` | \`${chainBreaks.length}\` | ${chainPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 非规范国籍代码数（非 2 字母 ISO 代码） | \`0\` | \`${nonIsoNationalities.length}\` | ${natPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 异常/主页/残缺来源链接数（\`source_url\`） | \`0\` | \`${dirtySourceUrls.length}\` | ${urlPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 全表最大双人共事赛季数（\`sharedSeasonsCount\`） | \`<= 14\` | \`${maxSharedSeasons}\` 赛季 | ${maxSharedPass ? "✅ PASS" : "❌ FAIL"} |`,
    `| 同选手同赛季多俱乐部挂靠条目数（含赛季中转会） | 人工复核清单 | \`${multiClubAnomalies.length}\` 条 | ℹ️ INFO |`,
    "",
    "## 2. 精确 14 个官方赛季分布核对",
    "",
    "| 序 | 赛季代码 | 中文标签 | 官方赛期 | 官方冠军 | 转会边数 | 大名单行数 |",
    "| :---: | :--- | :---: | :---: | :---: | :---: | :---: |",
  ];

  const trCountMap = new Map(transferSeasons.map((s) => [s.code, s.count]));
  const srCountMap = new Map(rosterSeasons.map((s) => [s.code, s.count]));
  for (const season of OFFICIAL_PEL_SEASONS) {
    lines.push(
      `| ${season.order + 1} | \`${season.code}\` | ${season.label} | ${season.startDate} ~ ${season.endDate} | **${season.championCode}** | ${trCountMap.get(season.code) ?? 0} | ${srCountMap.get(season.code) ?? 0} |`,
    );
  }
  if (ghostSeasons.length > 0) {
    lines.push("");
    lines.push(`> ⚠️ 检测到非法幽灵赛季：${ghostSeasons.map((s) => `\`${s}\``).join(", ")}`);
  }

  lines.push("");
  lines.push("## 3. 大小写重复选手检测");
  lines.push("");
  if (duplicateHandleGroups.length === 0) {
    lines.push("_0 组疑似大小写/空白分裂选手。_");
  } else {
    for (const [norm, items] of duplicateHandleGroups) {
      lines.push(
        `- \`${norm}\`: ${items.map((i) => `\`${i.id}\` (${i.handle} / ${i.slug})`).join(" vs ")}`,
      );
    }
  }

  lines.push("");
  lines.push("## 4. 双人共事赛季数 Top 10（校验 <= 14）");
  lines.push("");
  lines.push("| 排名 | 选手 A | 选手 B | 共事官方赛季数 |");
  lines.push("| :---: | :--- | :--- | :---: |");
  topPairs.forEach((pair, idx) => {
    lines.push(
      `| ${idx + 1} | ${pair.p1Handle} | ${pair.p2Handle} | **${pair.sharedSeasonsCount}** |`,
    );
  });

  lines.push("");
  lines.push("## 5. 单人同赛季多俱乐部挂靠清单（最多列前 30 条）");
  lines.push("");
  if (multiClubAnomalies.length === 0) {
    lines.push("_无同选手同赛季挂靠多俱乐部记录。_");
  } else {
    lines.push(
      `共 \`${multiClubAnomalies.length}\` 条（多为赛季中/转会窗同赛季内跨队转会，便于人工抽检是否合理）：`,
    );
    lines.push("");
    lines.push("| 选手 | 官方赛季 | 挂靠俱乐部 |");
    lines.push("| :--- | :---: | :--- |");
    for (const item of multiClubAnomalies.slice(0, 30)) {
      lines.push(
        `| ${item.playerHandle} | ${formatSeasonLabel(item.seasonCode)} (\`${item.seasonCode}\`) | ${item.clubs.join(" / ")} |`,
      );
    }
  }

  lines.push("");
  lines.push("## 6. Top 15 核心明星选手完整转会履历核对表");
  lines.push("");
  lines.push("| # | 选手 | 实名 | 当前状态/俱乐部 | 共事队友数 | 完整转会履历（按时间正序） |");
  lines.push("| :---: | :--- | :--- | :---: | :---: | :--- |");

  chosenStarIds.forEach((pid, idx) => {
    const p = playerById.get(pid);
    if (!p) return;
    const clubCode = p.currentFranchiseId
      ? (params.franchiseById.get(p.currentFranchiseId)?.canonicalCode ?? p.currentFranchiseId)
      : p.status;
    const trs = transfersByPlayer.get(pid) ?? [];
    const summary =
      trs.length === 0
        ? "_无公开转会边_"
        : trs
            .map((t) => {
              const fromCode = t.fromFranchiseId
                ? (params.franchiseById.get(t.fromFranchiseId)?.canonicalCode ?? t.fromFranchiseId)
                : (t.fromExternalTeam ?? (t.transferType === "debut_join" ? "首签" : "FA"));
              const toCode = t.toFranchiseId
                ? (params.franchiseById.get(t.toFranchiseId)?.canonicalCode ?? t.toFranchiseId)
                : (t.toExternalTeam ?? (t.transferType === "retire" ? "退役" : "离队"));
              const feeStr = formatFeeCnyWan(t.feeCny);
              const feeTag = feeStr
                ? ` (${feeStr}${t.feeSource === "community_reported" ? "·媒报" : ""})`
                : "";
              const typeTag = formatTransferTypeLabel(t.transferType);
              return `${t.transferDate} [${formatSeasonLabel(t.seasonCode)}] ${typeTag} ${fromCode}→${toCode}${feeTag}`;
            })
            .join("<br>");
    lines.push(
      `| ${idx + 1} | **${p.currentHandle}** (\`${p.liquipediaSlug}\`) | ${p.realNameZh ?? "-"} | ${clubCode} | ${teammateCounts.get(pid)?.size ?? 0} | ${summary} |`,
    );
  });

  // Section 7: Full active roster snapshot & transferType breakdown
  lines.push("");
  lines.push(
    `## 7. 全联盟 ${PEL_FRANCHISES.length} 支俱乐部当前在役大名单（基于 2026 夏官方注册名单）`,
  );
  lines.push("");
  lines.push("| 俱乐部 | 选手数 | 赛训数 | 当前在役选手名单 |");
  lines.push("| :--- | :---: | :---: | :--- |");
  const activePlayersByClub = new Map<string, string[]>();
  const activeStaffByClub = new Map<string, string[]>();
  for (const p of allPlayers) {
    if (p.status !== "active" || !p.currentFranchiseId) {
      continue;
    }
    if (p.primaryRole === "player") {
      const list = activePlayersByClub.get(p.currentFranchiseId) ?? [];
      list.push(p.currentHandle);
      activePlayersByClub.set(p.currentFranchiseId, list);
    } else {
      const list = activeStaffByClub.get(p.currentFranchiseId) ?? [];
      list.push(`${p.currentHandle}(${p.primaryRole})`);
      activeStaffByClub.set(p.currentFranchiseId, list);
    }
  }
  for (const franchise of PEL_FRANCHISES) {
    const pList = (activePlayersByClub.get(franchise.id) ?? []).sort((a, b) => a.localeCompare(b));
    const sList = (activeStaffByClub.get(franchise.id) ?? []).sort((a, b) => a.localeCompare(b));
    lines.push(
      `| **${franchise.canonicalCode}** (${franchise.canonicalNameZh}) | ${pList.length} | ${sList.length} | ${pList.length > 0 ? pList.join("、") : "_未参与 2026 夏正赛_"} |`,
    );
  }

  lines.push("");
  lines.push("## 8. 全库转会语义分类分布");
  lines.push("");
  const typeCounts = new Map<string, number>();
  for (const tr of allTransfers) {
    typeCounts.set(tr.transferType, (typeCounts.get(tr.transferType) ?? 0) + 1);
  }
  lines.push("| 类型代码 | 中文语义 | 条数 |");
  lines.push("| :--- | :--- | :---: |");
  for (const [tt, cnt] of [...typeCounts.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`| \`${tt}\` | ${formatTransferTypeLabel(tt)} | ${cnt} |`);
  }

  lines.push("");
  await writeFile(AUDIT_REPORT_PATH, `${lines.join("\n").trim()}\n`, "utf-8");
  console.log(`[ingest-pel] Data audit report written to ${AUDIT_REPORT_PATH}`);
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const elapsed = (): string => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const { forceRefresh, limitMonths } = parseCliArgs(process.argv.slice(2));
  console.log(
    `[ingest-pel] [phase 1/8] Starting PEL ETL (refresh=${forceRefresh}, limitMonths=${limitMonths ?? "all"})...`,
  );

  // 1. Ensure 20 full-color team SVG crests exist in apps/web/public/logos/teams/
  const logoFiles = await generateAllTeamLogos(REPO_ROOT);
  console.log(
    `[ingest-pel] [phase 1/8] Ensured ${logoFiles.length} team SVG crests (${elapsed()}).`,
  );

  // 2. Fetch 20 PEL team pages + 14 official PEL tournament pages + Transfers Navbox + 72 monthly pages
  const client = new LiquipediaEtlClient({ cacheDir: CACHE_DIR, forceRefresh });
  const teamTitles = PEL_FRANCHISES.map((f) => f.liquipediaPage);
  console.log(
    `[ingest-pel] [phase 2/8] Fetching ${teamTitles.length} PEL franchise pages + ${OFFICIAL_PEL_TOURNAMENT_PAGES.length} official tournament pages...`,
  );
  const teamPages = await client.fetchPagesBatch(teamTitles);
  const teamPageByTitle = new Map<string, FetchedWikiPage>();
  const teamPagesMissing: string[] = [];
  for (const page of teamPages) {
    teamPageByTitle.set(page.requestedTitle, page);
    if (page.missing) {
      teamPagesMissing.push(page.requestedTitle);
    }
  }

  const tournamentPages = await client.fetchPagesBatch(
    OFFICIAL_PEL_TOURNAMENT_PAGES.map((p) => p.title),
  );
  const tournamentPageBySeason = new Map<OfficialPelSeasonCode, FetchedWikiPage>();
  OFFICIAL_PEL_TOURNAMENT_PAGES.forEach((meta, idx) => {
    const page = tournamentPages[idx];
    if (page) {
      tournamentPageBySeason.set(meta.seasonCode, page);
    }
  });

  console.log(
    `[ingest-pel] [phase 2/8] Fetching "Template:Transfers Navbox" & 2021-2026 all-12-months transfer pages (${elapsed()})...`,
  );
  const navboxPage = await client.fetchPage("Template:Transfers Navbox");
  const allMonthlyPages = extractMonthlyTransferPagesFromNavbox(navboxPage.wikitext);
  const targetMonthlyPages = selectTargetMonthlyPages(allMonthlyPages, limitMonths);
  console.log(
    `[ingest-pel] [phase 2/8] Fetching ${targetMonthlyPages.length} monthly transfer pages (net=${client.networkRequestCount}, cache=${client.cacheHitCount})...`,
  );
  const monthlyPages = await client.fetchPagesBatch(targetMonthlyPages);
  console.log(
    `[ingest-pel] [phase 2/8] Fetch complete in ${elapsed()} (networkRequests=${client.networkRequestCount}, cacheHits=${client.cacheHitCount}).`,
  );

  // 3. Parse team pages, 14 official tournament pages, & monthly transfer pages
  console.log(
    `[ingest-pel] [phase 3/8] Parsing redirects, infoboxes, team pages, and 14 official tournament rosters...`,
  );
  const franchiseMatcher = createFranchiseMatcher(PEL_FRANCHISES);
  const playerRegistry = new PlayerRegistry();

  // Pre-load MediaWiki player redirects, curated manual redirects, & Infoboxes (0 network calls)
  // so bilingual/alias redirects (e.g. 青稚 -> Qz -> Qzz, 北戎 -> Brong, 雕稳健 -> Eagle) merge deterministically.
  const cachedPlayerData = await loadCachedPlayerInfoboxes();
  for (const redir of cachedPlayerData.redirects) {
    playerRegistry.registerCanonicalRedirect(redir.from, redir.to);
  }
  const manualAliases = await loadManualAliases();
  let manualRedirectCount = 0;
  for (const entry of manualAliases) {
    for (const fromSlug of entry.canonicalRedirects ?? []) {
      playerRegistry.registerCanonicalRedirect(fromSlug, entry.liquipediaSlug);
      manualRedirectCount += 1;
    }
  }
  console.log(
    `[ingest-pel] [phase 3/8] Loaded ${cachedPlayerData.infoboxes.length} cached player Infoboxes (${cachedPlayerData.redirects.length} wiki redirects + ${manualRedirectCount} curated redirects).`,
  );
  const franchiseFoundedDates = new Map<string, string | null>();
  const franchiseChampionships = new Map<string, ParsedChampionship[]>();
  const allTimelineFees: ParsedTimelineFeeTransfer[] = [];
  const allTimelineDocs: Array<{ franchiseId: string; doc: ParsedTimelineDoc }> = [];
  const allSquadMembers: Array<{ franchiseId: string; member: ParsedSquadMember }> = [];
  const allOrganizationMembers: ParsedOrganizationMember[] = [];

  for (const franchise of PEL_FRANCHISES) {
    const page = teamPageByTitle.get(franchise.liquipediaPage);
    if (!page || page.missing || page.wikitext.length === 0) {
      franchiseFoundedDates.set(franchise.id, null);
      franchiseChampionships.set(franchise.id, []);
      continue;
    }

    const parsed = parseTeamPage(page.wikitext, franchise);
    franchiseFoundedDates.set(franchise.id, parsed.foundedDate);
    franchiseChampionships.set(franchise.id, parsed.championships);
    allTimelineFees.push(...parsed.timelineFeeTransfers);

    for (const doc of parsed.timelineDocs) {
      allTimelineDocs.push({ franchiseId: franchise.id, doc });
    }
    allOrganizationMembers.push(...parsed.organizationMembers);

    for (const member of parsed.squadMembers) {
      if (
        franchise.pelActiveUntil &&
        (member.squadSection === "active" ||
          (member.joinedDate && member.joinedDate > franchise.pelActiveUntil))
      ) {
        continue;
      }
      allSquadMembers.push({ franchiseId: franchise.id, member });
      const status: PlayerStatus =
        member.squadSection === "active"
          ? "active"
          : member.squadSection === "inactive"
            ? "inactive"
            : "free_agent";
      playerRegistry.upsertPlayer({
        liquipediaSlug: member.liquipediaSlug,
        handle: member.handle,
        realNameZh: member.realNameZh,
        realNamePinyin: member.realNamePinyin,
        role: member.role,
        status,
        franchiseId: member.squadSection === "former" ? null : franchise.id,
        eventDate: member.leftDate ?? member.joinedDate ?? "2020-01-01",
        preferAuthoritativeStatus: member.squadSection === "active",
      });
    }
  }

  const allTransferEvents: ParsedTransferEvent[] = [];
  const unmatchedTeamCounts = new Map<string, number>();
  let totalTransferRowsScanned = 0;

  for (const page of monthlyPages) {
    if (page.missing || page.wikitext.length === 0) {
      continue;
    }
    const parsed = parseTransferRows(page.wikitext, page.canonicalTitle, franchiseMatcher);
    totalTransferRowsScanned += parsed.totalRowsScanned;
    allTransferEvents.push(...parsed.events);
    for (const rawTeam of parsed.unmatchedTeams) {
      unmatchedTeamCounts.set(rawTeam, (unmatchedTeamCounts.get(rawTeam) ?? 0) + 1);
    }
  }

  // Sort chronologically so latest status/club updates deterministically
  allTransferEvents.sort((a, b) => a.transferDate.localeCompare(b.transferDate));

  // Register players from transfer events and construct transfer records
  const transferMap = new Map<string, NewTransfer>();
  const transferLookupList: NewTransfer[] = [];

  const pelActiveUntilByFranchise = new Map<string, string>();
  for (const f of PEL_FRANCHISES) {
    if (f.pelActiveUntil) {
      pelActiveUntilByFranchise.set(f.id, f.pelActiveUntil);
    }
  }

  for (const ev of allTransferEvents) {
    if (!isOfficialPelSeasonCode(ev.seasonCode)) {
      continue;
    }

    // Drop non-PEL international moves on multi-region orgs after they exited PEL (e.g. Wolves 2025+ PMSL)
    const fromCutoff = ev.fromFranchiseId
      ? pelActiveUntilByFranchise.get(ev.fromFranchiseId)
      : undefined;
    const toCutoff = ev.toFranchiseId ? pelActiveUntilByFranchise.get(ev.toFranchiseId) : undefined;
    const fromPastCutoff = Boolean(fromCutoff && ev.transferDate > fromCutoff);
    const toPastCutoff = Boolean(toCutoff && ev.transferDate > toCutoff);
    if (
      (fromPastCutoff && (!ev.toFranchiseId || toPastCutoff)) ||
      (toPastCutoff && (!ev.fromFranchiseId || fromPastCutoff))
    ) {
      continue;
    }

    const derivedStatus: PlayerStatus =
      ev.transferType === "retire"
        ? "retired"
        : ev.roleTo?.toLowerCase().includes("inactive")
          ? "inactive"
          : ev.toFranchiseId
            ? "active"
            : "free_agent";

    const player = playerRegistry.upsertPlayer({
      liquipediaSlug: ev.liquipediaSlug,
      handle: ev.playerHandle,
      nationality: ev.nationality,
      role: ev.personRole,
      status: derivedStatus,
      franchiseId: ev.toFranchiseId,
      eventDate: ev.transferDate,
    });

    const sourceKey = makeDeterministicTransferKey([
      "row",
      ev.sourcePage,
      ev.transferDate,
      player.id,
      ev.fromFranchiseId ?? ev.fromExternalTeam ?? "none",
      ev.toFranchiseId ?? ev.toExternalTeam ?? "none",
      ev.transferType,
    ]);

    if (!transferMap.has(sourceKey)) {
      const row: NewTransfer = {
        sourceKey,
        playerId: player.id,
        fromFranchiseId: ev.fromFranchiseId,
        toFranchiseId: ev.toFranchiseId,
        fromExternalTeam: ev.fromExternalTeam,
        toExternalTeam: ev.toExternalTeam,
        transferDate: ev.transferDate,
        rawDateText: ev.rawDateText,
        datePrecision: ev.datePrecision,
        seasonCode: ev.seasonCode,
        windowType: ev.windowType,
        transferType: ev.transferType,
        roleFrom: ev.roleFrom,
        roleTo: ev.roleTo,
        feeCny: null,
        feeSource: "undisclosed",
        feeSourceNote: null,
        isTopBid: false,
        sourceUrl: ev.sourceUrl,
        sourcePage: ev.sourcePage,
        notes: ev.notes,
      };
      transferMap.set(sourceKey, row);
      transferLookupList.push(row);
    }
  }

  // Parse all 14 official PEL tournament pages into authoritative season rosters & register players
  const tournamentRosterInputs: TournamentRosterInput[] = [];
  const activeFranchisesIn2026Summer = new Set<string>();
  for (const meta of OFFICIAL_PEL_TOURNAMENT_PAGES) {
    const page = tournamentPageBySeason.get(meta.seasonCode);
    if (!page || page.missing || page.wikitext.length === 0) {
      console.warn(`[ingest-pel] Warning: missing tournament page for ${meta.seasonCode}`);
      continue;
    }
    const seasonStartDate =
      OFFICIAL_PEL_SEASON_BY_CODE.get(meta.seasonCode)?.startDate ?? "2021-03-11";
    const parsedEntries = parseTournamentPageRosters(
      page.wikitext,
      meta.seasonCode,
      franchiseMatcher,
    );
    for (const entry of parsedEntries) {
      if (meta.seasonCode === "2026-Summer") {
        activeFranchisesIn2026Summer.add(entry.franchiseId);
      }
      const player = playerRegistry.upsertPlayer({
        liquipediaSlug: entry.liquipediaSlug,
        handle: entry.handle,
        nationality: entry.nationality,
        role: entry.role,
        status: "active",
        franchiseId: entry.franchiseId,
        eventDate: seasonStartDate,
      });
      tournamentRosterInputs.push({
        franchiseId: entry.franchiseId,
        playerId: player.id,
        seasonCode: entry.seasonCode,
        role: entry.role,
      });
    }
  }
  console.log(
    `[ingest-pel] [phase 4/8] Parsed ${allTransferEvents.length} PEL transfer events + ${tournamentRosterInputs.length} official 14-season tournament roster slots (${activeFranchisesIn2026Summer.size} franchises active in 2026-Summer, ${elapsed()}).`,
  );

  // Enrich players from locally cached {{Infobox player}} metadata (canonical ID, localid, ids, realNameZh/Pinyin)
  for (const infobox of cachedPlayerData.infoboxes) {
    playerRegistry.applyPlayerInfobox(infobox);
  }

  // Enrich registered staff/players with real names from {{ActiveOrganizationAuto}} / {{FormerOrganizationAuto}}.
  // Process active entries before former entries and newer joinedDates first so stale 2020 typos cannot win.
  const sortedOrgMembers = [...allOrganizationMembers].sort((a, b) => {
    if (a.section !== b.section) {
      return a.section === "active" ? -1 : 1;
    }
    return (b.joinedDate ?? "").localeCompare(a.joinedDate ?? "");
  });
  let orgEnrichedCount = 0;
  for (const orgMember of sortedOrgMembers) {
    if (playerRegistry.enrichFromOrganizationMember(orgMember)) {
      orgEnrichedCount += 1;
    }
  }
  if (orgEnrichedCount > 0) {
    console.log(
      `[ingest-pel] [phase 4/8] Enriched ${orgEnrichedCount} staff/player real names from OrganizationAuto tables.`,
    );
  }

  // Apply curated manual aliases early so fee & player-page matching can resolve canonical casing & nicknames
  for (const entry of manualAliases) {
    for (const item of entry.aliases) {
      playerRegistry.addManualAlias(entry.liquipediaSlug, item.alias, item.aliasType);
    }
  }

  // Supplement official fees from any locally cached player Liquipedia pages (0 extra network calls)
  let playerPageFeesExtracted = 0;
  for (const player of playerRegistry.all()) {
    const cachedWikitext =
      cachedPlayerData.wikitextByCanonicalTitle.get(player.liquipediaSlug) ??
      (await readCachedPlayerWikitext(player.liquipediaSlug));
    if (!cachedWikitext) {
      continue;
    }
    const extraFees = parsePlayerPageFees({
      wikitext: cachedWikitext,
      playerSlug: player.liquipediaSlug,
      playerHandle: player.currentHandle,
      matchFranchise: franchiseMatcher,
    });
    if (extraFees.length > 0) {
      playerPageFeesExtracted += extraFees.length;
      allTimelineFees.push(...extraFees);
    }
  }

  // 4. Cross-match official Liquipedia timeline & player-page fees onto transfers
  for (const feeEv of allTimelineFees) {
    if (!isOfficialPelSeasonCode(feeEv.seasonCode)) {
      continue;
    }

    const player = playerRegistry.upsertPlayer({
      liquipediaSlug: feeEv.liquipediaSlug,
      handle: feeEv.playerHandle,
      eventDate: feeEv.transferDate,
    });

    let bestMatch: NewTransfer | null = null;
    let bestDiff = Number.POSITIVE_INFINITY;

    for (const tr of transferLookupList) {
      if (tr.playerId !== player.id || tr.toFranchiseId !== feeEv.toFranchiseId) {
        continue;
      }
      const diff = dateDiffDays(tr.transferDate, feeEv.transferDate);
      if (diff <= FEE_MATCH_WINDOW_DAYS && diff < bestDiff) {
        bestDiff = diff;
        bestMatch = tr;
      }
    }

    if (bestMatch) {
      if (bestMatch.feeCny === null || bestMatch.feeCny === undefined) {
        bestMatch.feeCny = feeEv.feeCny;
        bestMatch.feeSource = "official";
        bestMatch.feeSourceNote = `Liquipedia (${feeEv.sourcePage})`;
      }
      if (!bestMatch.sourceUrl && feeEv.sourceUrl) {
        bestMatch.sourceUrl = feeEv.sourceUrl;
      }
      if (!bestMatch.notes) {
        bestMatch.notes = feeEv.notes;
      }
    } else {
      const sourceKey = makeDeterministicTransferKey([
        "timeline_fee",
        feeEv.transferDate,
        player.id,
        feeEv.toFranchiseId,
        String(feeEv.feeCny),
      ]);
      if (!transferMap.has(sourceKey)) {
        const supplemental: NewTransfer = {
          sourceKey,
          playerId: player.id,
          fromFranchiseId: null,
          toFranchiseId: feeEv.toFranchiseId,
          fromExternalTeam: null,
          toExternalTeam: null,
          transferDate: feeEv.transferDate,
          rawDateText: feeEv.rawDateText,
          datePrecision: feeEv.datePrecision,
          seasonCode: feeEv.seasonCode,
          windowType: feeEv.windowType,
          transferType: feeEv.windowType === "draft" ? "draft" : "permanent",
          roleFrom: null,
          roleTo: null,
          feeCny: feeEv.feeCny,
          feeSource: "official",
          feeSourceNote: `Liquipedia (${feeEv.sourcePage})`,
          isTopBid: false,
          sourceUrl: feeEv.sourceUrl,
          sourcePage: feeEv.sourcePage,
          notes: feeEv.notes,
        };
        transferMap.set(sourceKey, supplemental);
        transferLookupList.push(supplemental);
      }
    }
  }

  // Re-apply Infobox metadata & manual aliases in case timeline fees registered any additional players
  for (const infobox of cachedPlayerData.infoboxes) {
    playerRegistry.applyPlayerInfobox(infobox);
  }
  for (const entry of manualAliases) {
    for (const item of entry.aliases) {
      playerRegistry.addManualAlias(entry.liquipediaSlug, item.alias, item.aliasType);
    }
  }

  // 4b. Apply curated transfer overrides (`scripts/etl/transfer-overrides.json`) for verified Liquipedia omissions
  const transferOverrides = await loadTransferOverrides(TRANSFER_OVERRIDES_PATH);
  const overrideResult = applyTransferOverrides({
    transfers: transferLookupList,
    overrides: transferOverrides,
    playerRegistry,
  });
  if (
    overrideResult.appliedCount > 0 ||
    overrideResult.droppedCount > 0 ||
    overrideResult.addedCount > 0
  ) {
    console.log(
      `[ingest-pel] Applied transfer-overrides.json: modified=${overrideResult.appliedCount}, dropped=${overrideResult.droppedCount}, added=${overrideResult.addedCount}.`,
    );
  }

  // 4b-ii. Coalesce split staff leave+join announcements within 1 day into continuous A -> B staff edges
  const { transfers: coalescedTransfers, coalescedCount } = coalesceSplitStaffTransfers(
    transferLookupList,
    1,
  );
  if (coalescedCount > 0) {
    console.log(
      `[ingest-pel] Coalesced ${coalescedCount} split staff leave+join announcement pair(s) into continuous A->B moves.`,
    );
  }

  // 4b-iii. Drop redundant pre-transfer farewell `release` rows superseded by same-club `permanent` transfers within 15 days
  const { transfers: dedupedTransfers, droppedCount: preReleaseDropped } =
    deduplicatePreTransferReleases(coalescedTransfers, 15);
  if (preReleaseDropped > 0) {
    console.log(
      `[ingest-pel] Deduplicated ${preReleaseDropped} redundant pre-transfer farewell release row(s) superseded by same-club permanent transfers.`,
    );
  }

  const transferRows: NewTransfer[] = dedupedTransfers.sort((a, b) =>
    a.transferDate.localeCompare(b.transferDate),
  );

  // 4c. Apply validated community-reported fees (`scripts/etl/community-fees.json`)
  const communityFeeEntries = await loadAndValidateCommunityFees(COMMUNITY_FEES_PATH);
  const communityFeeResult = applyCommunityFeesToTransfers({
    transfers: transferRows,
    entries: communityFeeEntries,
    playerRegistry,
    matchFranchise: franchiseMatcher,
  });
  if (communityFeeResult.unmatchedEntries.length > 0) {
    console.warn(
      `[ingest-pel] Warning: ${communityFeeResult.unmatchedEntries.length} community-fees.json entries did not match any transfer: ${communityFeeResult.unmatchedEntries.map((e) => `${e.seasonCode}:${e.playerSlugOrHandle}(${e.fromFranchise ?? ""}->${e.toFranchise})`).join(", ")}`,
    );
  }

  // 5. Mark Top Bids (`isTopBid = true`): strictly the highest fee per official PEL season (ties allowed),
  //    subject to a minimum floor of ¥1,000,000 so sparse low-fee windows (e.g. ¥23万) are not crowned 标王.
  //    Seasons that already have explicit official Top Bid overrides in `transfer-overrides.json`
  //    (e.g. 2026-Spring / 2026-Summer where official prices are hidden) are preserved as authoritative.
  const seasonsWithExplicitTopBid = new Set<string>();
  for (const tr of transferRows) {
    if (tr.isTopBid) {
      seasonsWithExplicitTopBid.add(tr.seasonCode);
    }
  }
  const maxFeeBySeason = new Map<string, number>();
  for (const tr of transferRows) {
    if (seasonsWithExplicitTopBid.has(tr.seasonCode)) {
      continue;
    }
    if (tr.feeCny !== null && tr.feeCny !== undefined && tr.feeCny >= TOP_BID_MIN_FEE_CNY) {
      const prev = maxFeeBySeason.get(tr.seasonCode) ?? 0;
      if (tr.feeCny > prev) {
        maxFeeBySeason.set(tr.seasonCode, tr.feeCny);
      }
    }
  }
  for (const tr of transferRows) {
    if (seasonsWithExplicitTopBid.has(tr.seasonCode)) {
      continue;
    }
    if (tr.feeCny !== null && tr.feeCny !== undefined && tr.feeCny >= TOP_BID_MIN_FEE_CNY) {
      const seasonMax = maxFeeBySeason.get(tr.seasonCode) ?? 0;
      if (seasonMax > 0 && tr.feeCny === seasonMax) {
        tr.isTopBid = true;
      }
    }
  }

  // 5b. Reconcile authoritative 2026-Summer player statuses & refine earliest free_agent_in -> debut_join
  const reconcileStats = reconcilePlayerStatusesAndDebutTypes({
    playerRegistry,
    tournamentRosters: tournamentRosterInputs,
    transfers: transferRows,
  });
  console.log(
    `[ingest-pel] [phase 5/8] Reconciled player statuses: active=${reconcileStats.activePlayersCount}, retired=${reconcileStats.retiredPlayersCount}, inactive=${reconcileStats.inactivePlayersCount}, free_agent=${reconcileStats.freeAgentPlayersCount}; debutRefined=${reconcileStats.debutRefinedCount} (${elapsed()}).`,
  );

  // 6. Build Franchises, Players, Aliases, Bounded Season Rosters, Team Identities, Esports Docs
  const franchiseRows: NewFranchise[] = await Promise.all(
    PEL_FRANCHISES.map(async (f) => ({
      id: f.id,
      canonicalCode: f.canonicalCode,
      canonicalNameZh: f.canonicalNameZh,
      canonicalNameEn: f.canonicalNameEn,
      liquipediaPage: f.liquipediaPage,
      liquipediaAliases: [...f.liquipediaAliases],
      logoUrl: await resolveLocalTeamLogoUrl(REPO_ROOT, f.id, f.logoUrl),
      brandColor: f.brandColor,
      foundedDate: franchiseFoundedDates.get(f.id) ?? null,
      isActive:
        activeFranchisesIn2026Summer.size > 0 ? activeFranchisesIn2026Summer.has(f.id) : f.isActive,
    })),
  );

  const franchiseById = new Map(PEL_FRANCHISES.map((f) => [f.id, f]));

  // Build authoritative season_rosters strictly within the 14 official PEL seasons first,
  // then prune out-of-scope pre-2021 orphan records (0 transfers AND 0 official season rosters).
  const { rosterRows: boundedRosters, franchiseActiveSeasons } = buildBoundedSeasonRosters({
    squadMembers: allSquadMembers,
    transfers: transferRows.map((tr) => ({
      playerId: tr.playerId,
      fromFranchiseId: tr.fromFranchiseId ?? null,
      toFranchiseId: tr.toFranchiseId ?? null,
      transferDate: tr.transferDate,
      rawDateText: tr.rawDateText,
      datePrecision: tr.datePrecision ?? "day",
      seasonCode: tr.seasonCode,
      transferType: tr.transferType,
    })),
    playerRegistry,
    tournamentRosters: tournamentRosterInputs,
  });
  const rosterRows: NewSeasonRoster[] = boundedRosters;

  const referencedPlayerIds = new Set<string>([
    ...transferRows.map((tr) => tr.playerId),
    ...rosterRows.map((r) => r.playerId),
  ]);
  const allRegisteredPlayers = playerRegistry.all();
  const allCanonicalPlayers: PlayerRecord[] = allRegisteredPlayers.filter((p) =>
    referencedPlayerIds.has(p.id),
  );
  const prunedOrphanCount = allRegisteredPlayers.length - allCanonicalPlayers.length;
  if (prunedOrphanCount > 0) {
    console.log(
      `[ingest-pel] [phase 6/8] Pruned ${prunedOrphanCount} out-of-scope orphan player/staff record(s) with 0 transfers & 0 official season rosters.`,
    );
  }

  const playerRows: NewPlayer[] = await Promise.all(
    allCanonicalPlayers.map(async (p) => ({
      id: p.id,
      liquipediaSlug: p.liquipediaSlug,
      currentHandle: p.currentHandle,
      realNameZh: p.realNameZh,
      realNamePinyin: p.realNamePinyin,
      nationality: p.nationality,
      primaryRole: p.primaryRole,
      status: p.status,
      currentFranchiseId: p.currentFranchiseId,
      avatarUrl: await resolveLocalPlayerAvatarUrl(p.id),
    })),
  );

  const aliasMap = new Map<string, NewPlayerAlias>();
  for (const p of allCanonicalPlayers) {
    for (const [aliasNormalized, info] of p.aliases.entries()) {
      const key = `${p.id}::${aliasNormalized}`;
      if (!aliasMap.has(key)) {
        aliasMap.set(key, {
          playerId: p.id,
          alias: info.alias,
          aliasNormalized,
          aliasType: info.aliasType,
        });
      }
    }
  }
  const aliasRows = [...aliasMap.values()];
  console.log(
    `[ingest-pel] [phase 6/8] Built rows: players=${playerRows.length}, aliases=${aliasRows.length}, transfers=${transferRows.length}, seasonRosters=${rosterRows.length} (${elapsed()}).`,
  );

  // Build team_identities strictly for official 14 PEL seasons with authoritative champion markers
  const identityMap = new Map<string, NewTeamIdentity>();
  for (const franchise of PEL_FRANCHISES) {
    const seasons = franchiseActiveSeasons.get(franchise.id) ?? new Set<OfficialPelSeasonCode>();
    const parsedChamps = franchiseChampionships.get(franchise.id) ?? [];
    const champTitleBySeason = new Map<OfficialPelSeasonCode, string>();

    for (const champ of parsedChamps) {
      if (isOfficialPelSeasonCode(champ.seasonCode)) {
        seasons.add(champ.seasonCode);
        champTitleBySeason.set(champ.seasonCode, champ.championshipTitle);
      }
    }

    // Authoritative 14-season champion registry guarantees exact champion alignment
    for (const officialSeason of OFFICIAL_PEL_SEASONS) {
      if (officialSeason.championFranchiseId === franchise.id) {
        seasons.add(officialSeason.code);
        if (!champTitleBySeason.has(officialSeason.code)) {
          champTitleBySeason.set(officialSeason.code, officialSeason.championshipTitle);
        }
      }
    }

    if (seasons.size === 0) {
      seasons.add("2025-Spring");
    }

    for (const seasonCode of seasons) {
      const officialSeason = OFFICIAL_PEL_SEASON_BY_CODE.get(seasonCode);
      const isOfficialChampion = officialSeason?.championFranchiseId === franchise.id;
      const championshipTitle = isOfficialChampion
        ? (champTitleBySeason.get(seasonCode) ?? officialSeason?.championshipTitle ?? null)
        : null;

      const key = `${franchise.id}::${seasonCode}`;
      identityMap.set(key, {
        franchiseId: franchise.id,
        seasonCode,
        displayNameZh: franchise.canonicalNameZh,
        displayNameEn: franchise.canonicalNameEn,
        homeCity: franchise.homeCity,
        isChampion: isOfficialChampion,
        championshipTitle,
      });
    }
  }
  const teamIdentityRows = [...identityMap.values()];

  // Build esports_docs (timeline milestones + marquee transfer stories)
  const docMap = new Map<string, NewEsportsDoc>();
  for (const { franchiseId, doc } of allTimelineDocs) {
    const relatedPlayerIds = new Set<string>();
    for (const slug of doc.mentionedSlugs) {
      const matched = playerRegistry.findBySlugOrAlias(slug);
      if (matched && referencedPlayerIds.has(matched.id)) {
        relatedPlayerIds.add(matched.id);
      }
    }
    docMap.set(doc.sourceKey, {
      sourceKey: doc.sourceKey,
      title: doc.title,
      docType: "timeline_event",
      seasonCode: doc.seasonCode,
      relatedPlayerIds: [...relatedPlayerIds],
      relatedFranchiseIds: [franchiseId],
      content: doc.content,
      segmentedContent: segmentZhText(`${doc.title} ${doc.content}`),
      embedding: null,
      sourceUrl: doc.sourceUrl,
      publishedAt: doc.publishedAt,
    });
  }

  const playerById = new Map(allCanonicalPlayers.map((p) => [p.id, p]));
  for (const tr of transferRows) {
    if (tr.feeCny === null || tr.feeCny === undefined || tr.feeCny <= 0) {
      continue;
    }
    const player = playerById.get(tr.playerId);
    const toClub = tr.toFranchiseId ? franchiseById.get(tr.toFranchiseId) : undefined;
    const fromClub = tr.fromFranchiseId ? franchiseById.get(tr.fromFranchiseId) : undefined;
    if (!player || !toClub) {
      continue;
    }
    const bidLabel = tr.isTopBid ? "（标王）" : "";
    const fromText = fromClub ? `从${fromClub.canonicalNameZh}` : "";
    const feeWan = formatFeeCnyWan(tr.feeCny) ?? `¥${tr.feeCny.toLocaleString("en-US")}`;
    const sourceTag = tr.feeSource === "community_reported" ? "（媒报）" : "";
    const title = `${formatSeasonLabel(tr.seasonCode)} ${player.currentHandle} 转会 ${toClub.canonicalNameZh}${bidLabel}`;
    const content = `${tr.transferDate}，选手 ${player.currentHandle}${player.realNameZh ? `（${player.realNameZh}）` : ""} ${fromText}加盟 ${toClub.canonicalNameZh}（${toClub.canonicalNameEn}），转会费 ${feeWan}${sourceTag}${tr.isTopBid ? "，成为当期标王" : ""}。${tr.notes ? ` 备注：${tr.notes}` : ""}`;
    const sourceKey = `transfer_story:${tr.sourceKey}`;
    const relatedFranchiseIds = [
      ...(tr.fromFranchiseId ? [tr.fromFranchiseId] : []),
      ...(tr.toFranchiseId ? [tr.toFranchiseId] : []),
    ];

    docMap.set(sourceKey, {
      sourceKey,
      title,
      docType: "transfer_story",
      seasonCode: tr.seasonCode,
      relatedPlayerIds: [tr.playerId],
      relatedFranchiseIds,
      content,
      segmentedContent: segmentZhText(`${title} ${content}`),
      embedding: null,
      sourceUrl: tr.sourceUrl ?? null,
      publishedAt: tr.transferDate,
    });
  }
  const docRows = [...docMap.values()];

  // 7. Transactional full-rebuild idempotent upsert across all 7 tables
  // Clears stale derived rows (`season_rosters`, `team_identities`, `transfers`, `player_aliases`, `esports_docs`)
  // and obsolete merged players before rebuilding cleanly.
  console.log(
    `[ingest-pel] Rebuilding PostgreSQL cleanly: franchises=${franchiseRows.length}, identities=${teamIdentityRows.length}, players=${playerRows.length}, aliases=${aliasRows.length}, transfers=${transferRows.length}, rosters=${rosterRows.length}, docs=${docRows.length}`,
  );

  await db.transaction(async (tx) => {
    // 1) Clear derived/seasonal tables so ghost seasons & stale roster spans never linger
    await tx.delete(seasonRosters);
    await tx.delete(transfers);
    await tx.delete(playerAliases);
    await tx.delete(teamIdentities);
    await tx.delete(esportsDocs);

    // 2) Upsert franchises
    for (const chunk of chunkArray(franchiseRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(franchises)
        .values(chunk)
        .onConflictDoUpdate({
          target: franchises.id,
          set: {
            canonicalCode: sql`excluded.canonical_code`,
            canonicalNameZh: sql`excluded.canonical_name_zh`,
            canonicalNameEn: sql`excluded.canonical_name_en`,
            liquipediaPage: sql`excluded.liquipedia_page`,
            liquipediaAliases: sql`excluded.liquipedia_aliases`,
            logoUrl: sql`excluded.logo_url`,
            brandColor: sql`excluded.brand_color`,
            foundedDate: sql`excluded.founded_date`,
            isActive: sql`excluded.is_active`,
          },
        });
    }

    // 3) Upsert players (preserving existing avatar_url if already fetched) & remove obsolete player IDs
    // First remove obsolete player rows so unique liquipedia_slug updates cannot collide with stale rows
    const validPlayerIds = playerRows.map((p) => p.id);
    if (validPlayerIds.length > 0) {
      await tx.delete(players).where(notInArray(players.id, validPlayerIds));
    }

    for (const chunk of chunkArray(playerRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(players)
        .values(chunk)
        .onConflictDoUpdate({
          target: players.id,
          set: {
            liquipediaSlug: sql`excluded.liquipedia_slug`,
            currentHandle: sql`excluded.current_handle`,
            realNameZh: sql`excluded.real_name_zh`,
            realNamePinyin: sql`excluded.real_name_pinyin`,
            nationality: sql`excluded.nationality`,
            primaryRole: sql`excluded.primary_role`,
            status: sql`excluded.status`,
            currentFranchiseId: sql`excluded.current_franchise_id`,
            avatarUrl: sql`COALESCE(excluded.avatar_url, ${players.avatarUrl})`,
          },
        });
    }

    // 4) Insert clean team_identities, player_aliases, transfers, season_rosters, esports_docs
    for (const chunk of chunkArray(teamIdentityRows, UPSERT_CHUNK_SIZE)) {
      await tx.insert(teamIdentities).values(chunk);
    }

    for (const chunk of chunkArray(aliasRows, UPSERT_CHUNK_SIZE)) {
      await tx.insert(playerAliases).values(chunk);
    }

    for (const chunk of chunkArray(transferRows, UPSERT_CHUNK_SIZE)) {
      await tx.insert(transfers).values(chunk);
    }

    for (const chunk of chunkArray(rosterRows, UPSERT_CHUNK_SIZE)) {
      await tx.insert(seasonRosters).values(chunk);
    }

    for (const chunk of chunkArray(docRows, UPSERT_CHUNK_SIZE)) {
      await tx.insert(esportsDocs).values(chunk);
    }
  });
  console.log(`[ingest-pel] [phase 7/8] PostgreSQL transaction committed cleanly (${elapsed()}).`);

  // 8. Query authoritative post-ingest counts from DB and write scripts/ingest-report.md + scripts/data-audit.md
  console.log(`[ingest-pel] [phase 8/8] Writing ingest-report.md & data-audit.md...`);
  const generatedAt = new Date().toISOString();
  const [
    franchisesCount,
    identitiesCount,
    playersCount,
    aliasesCount,
    transfersCount,
    rostersCount,
    docsCount,
    feeStats,
  ] = await Promise.all([
    db.select({ value: count() }).from(franchises),
    db.select({ value: count() }).from(teamIdentities),
    db.select({ value: count() }).from(players),
    db.select({ value: count() }).from(playerAliases),
    db.select({ value: count() }).from(transfers),
    db.select({ value: count() }).from(seasonRosters),
    db.select({ value: count() }).from(esportsDocs),
    db.execute<{
      with_fee: string;
      official_fees: string;
      community_fees: string;
      top_bids: string;
    }>(sql`
      SELECT
        COUNT(*) FILTER (WHERE fee_cny IS NOT NULL) AS with_fee,
        COUNT(*) FILTER (WHERE fee_source = 'official') AS official_fees,
        COUNT(*) FILTER (WHERE fee_source = 'community_reported') AS community_fees,
        COUNT(*) FILTER (WHERE is_top_bid = true) AS top_bids
      FROM transfers
    `),
  ]);

  const topBidsPreview = transferRows
    .filter((tr) => tr.isTopBid)
    .sort((a, b) => {
      const seasonCmp = compareSeasonCodes(a.seasonCode, b.seasonCode);
      if (seasonCmp !== 0) {
        return seasonCmp;
      }
      return (b.feeCny ?? 0) - (a.feeCny ?? 0);
    })
    .map((tr) => ({
      transferDate: tr.transferDate,
      seasonCode: tr.seasonCode,
      playerHandle: playerById.get(tr.playerId)?.currentHandle ?? tr.playerId,
      toFranchiseCode:
        (tr.toFranchiseId ? franchiseById.get(tr.toFranchiseId)?.canonicalCode : null) ??
        tr.toExternalTeam ??
        "-",
      feeCny: tr.feeCny ?? null,
      feeSource: tr.feeSource ?? "undisclosed",
    }));

  const unmatchedTop15 = [...unmatchedTeamCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([rawTeam, countVal]) => ({ rawTeam, count: countVal }));

  const report = buildIngestReport({
    generatedAt,
    networkRequests: client.networkRequestCount,
    cacheHits: client.cacheHitCount,
    teamPagesFetched: teamPages.length,
    teamPagesMissing,
    monthlyPagesFetched: monthlyPages.length,
    totalTransferRowsScanned,
    playerPageFeesExtracted,
    communityFeesApplied: communityFeeResult.appliedCount,
    counts: {
      franchises: Number(franchisesCount[0]?.value ?? 0),
      teamIdentities: Number(identitiesCount[0]?.value ?? 0),
      players: Number(playersCount[0]?.value ?? 0),
      playerAliases: Number(aliasesCount[0]?.value ?? 0),
      transfers: Number(transfersCount[0]?.value ?? 0),
      transfersWithFee: Number(feeStats.rows[0]?.with_fee ?? 0),
      officialFeeTransfers: Number(feeStats.rows[0]?.official_fees ?? 0),
      communityFeeTransfers: Number(feeStats.rows[0]?.community_fees ?? 0),
      topBidTransfers: Number(feeStats.rows[0]?.top_bids ?? 0),
      seasonRosters: Number(rostersCount[0]?.value ?? 0),
      esportsDocs: Number(docsCount[0]?.value ?? 0),
    },
    topBidsPreview,
    unmatchedTop15,
  });

  await writeFile(REPORT_PATH, report, "utf-8");
  console.log(`[ingest-pel] Complete! Report written to ${REPORT_PATH}`);

  await generateDataAuditReport({ generatedAt, franchiseById });
}

main()
  .catch((err: unknown) => {
    console.error("[ingest-pel] Fatal error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
