import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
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
import type { PersonRole, PlayerAliasType, PlayerStatus } from "@pel/shared";
import { config as loadEnv } from "dotenv";
import { count, sql } from "drizzle-orm";
import { resolveLocalTeamLogoUrl } from "./fetch-team-logos.js";
import { generateAllTeamLogos } from "./generate-team-logos.js";
import {
  extractMonthlyTransferPagesFromNavbox,
  type FetchedWikiPage,
  LiquipediaEtlClient,
} from "./liquipedia-client.js";
import { createFranchiseMatcher, PEL_FRANCHISES } from "./pel-franchises.js";
import {
  type ParsedChampionship,
  type ParsedSquadMember,
  type ParsedTimelineDoc,
  type ParsedTimelineFeeTransfer,
  type ParsedTransferEvent,
  parseTeamPage,
  parseTransferRows,
} from "./wikitext-parser.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const CACHE_DIR = path.join(REPO_ROOT, "scripts", ".cache");
const REPORT_PATH = path.join(REPO_ROOT, "scripts", "ingest-report.md");
const MANUAL_ALIASES_PATH = path.join(__dirname, "manual-aliases.json");

loadEnv({ path: path.join(REPO_ROOT, ".env") });

const TARGET_YEARS = new Set(["2021", "2022", "2023", "2024", "2025", "2026"]);
const TARGET_MONTHS = new Set(["January", "February", "May", "June", "July", "August", "December"]);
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

const PEL_SEASON_WINDOWS: ReadonlyArray<{ code: string; start: string; end: string }> = [
  { code: "2020-S1", start: "2020-01-01", end: "2020-05-31" },
  { code: "2020-S2", start: "2020-06-01", end: "2020-08-31" },
  { code: "2020-S3", start: "2020-09-01", end: "2020-12-31" },
  { code: "2021-S1", start: "2021-01-01", end: "2021-03-31" },
  { code: "2021-S2", start: "2021-04-01", end: "2021-06-30" },
  { code: "2021-S3", start: "2021-07-01", end: "2021-09-30" },
  { code: "2021-S4", start: "2021-10-01", end: "2021-12-31" },
  { code: "2022-Spring", start: "2022-01-01", end: "2022-04-30" },
  { code: "2022-Summer", start: "2022-05-01", end: "2022-12-31" },
  { code: "2023-Spring", start: "2023-01-01", end: "2023-04-30" },
  { code: "2023-Summer", start: "2023-05-01", end: "2023-12-31" },
  { code: "2024-Spring", start: "2024-01-01", end: "2024-04-30" },
  { code: "2024-Summer", start: "2024-05-01", end: "2024-08-31" },
  { code: "2024-Fall", start: "2024-09-01", end: "2024-12-31" },
  { code: "2025-Spring", start: "2025-01-01", end: "2025-04-30" },
  { code: "2025-Summer", start: "2025-05-01", end: "2025-06-30" },
  { code: "2025-Fall", start: "2025-07-01", end: "2025-12-31" },
  { code: "2026-Spring", start: "2026-01-01", end: "2026-04-30" },
  { code: "2026-Summer", start: "2026-05-01", end: "2026-06-30" },
  { code: "2026-Fall", start: "2026-07-01", end: "2026-12-31" },
];

const TOP_BID_ABSOLUTE_THRESHOLD_CNY = 3_000_000;
const FEE_MATCH_WINDOW_DAYS = 14;
const UPSERT_CHUNK_SIZE = 200;

interface ManualAliasEntry {
  liquipediaSlug: string;
  aliases: Array<{ alias: string; aliasType: PlayerAliasType }>;
}

interface PlayerRecord {
  id: string;
  liquipediaSlug: string;
  currentHandle: string;
  realNameZh: string | null;
  realNamePinyin: string | null;
  nationality: string;
  primaryRole: PersonRole;
  status: PlayerStatus;
  currentFranchiseId: string | null;
  latestEventDate: string;
  aliases: Map<string, { alias: string; aliasType: PlayerAliasType }>;
}

function normalizeAliasKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, "");
}

function makeDeterministicPlayerId(liquipediaSlug: string): string {
  const normalized = liquipediaSlug.trim().replace(/\s+/g, " ");
  const asciiPart = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const hash = createHash("sha256").update(normalized.toLowerCase()).digest("hex").slice(0, 8);
  return asciiPart.length > 0 ? `p_${asciiPart}_${hash}` : `p_${hash}`;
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

class PlayerRegistry {
  private readonly bySlugNorm = new Map<string, PlayerRecord>();
  private readonly byAliasNorm = new Map<string, PlayerRecord[]>();

  private registerAliasIndex(
    record: PlayerRecord,
    alias: string,
    aliasType: PlayerAliasType,
  ): void {
    const cleaned = alias.trim();
    if (cleaned.length === 0) {
      return;
    }
    const norm = normalizeAliasKey(cleaned);
    if (norm.length === 0) {
      return;
    }
    if (!record.aliases.has(norm)) {
      record.aliases.set(norm, { alias: cleaned, aliasType });
    }
    const list = this.byAliasNorm.get(norm) ?? [];
    if (!list.includes(record)) {
      list.push(record);
      this.byAliasNorm.set(norm, list);
    }
  }

  public upsertPlayer(input: {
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
  }): PlayerRecord {
    const cleanSlug = input.liquipediaSlug.trim().replace(/\s+/g, " ");
    const cleanHandle = input.handle.trim() || cleanSlug;
    const slugNorm = normalizeAliasKey(cleanSlug);

    let record = this.bySlugNorm.get(slugNorm);

    // If not matched by exact slug, check if an existing disambiguated record uniquely matches the handle
    if (!record && !cleanSlug.includes("(")) {
      const candidates = this.byAliasNorm.get(slugNorm);
      if (candidates && candidates.length === 1 && candidates[0]) {
        record = candidates[0];
      }
    }

    if (!record) {
      record = {
        id: makeDeterministicPlayerId(cleanSlug),
        liquipediaSlug: cleanSlug,
        currentHandle: cleanHandle,
        realNameZh: input.realNameZh ?? null,
        realNamePinyin: input.realNamePinyin ?? null,
        nationality: input.nationality || "cn",
        primaryRole: input.role ?? "player",
        status: input.status ?? "active",
        currentFranchiseId: input.franchiseId ?? null,
        latestEventDate: input.eventDate ?? "1970-01-01",
        aliases: new Map(),
      };
      this.bySlugNorm.set(slugNorm, record);
    } else {
      if (input.realNameZh && !record.realNameZh) {
        record.realNameZh = input.realNameZh;
      }
      if (input.realNamePinyin && !record.realNamePinyin) {
        record.realNamePinyin = input.realNamePinyin;
      }
      if (input.nationality && record.nationality === "cn" && input.nationality !== "cn") {
        record.nationality = input.nationality;
      }
      if (input.role && input.role !== "player" && record.primaryRole === "player") {
        record.primaryRole = input.role;
      }

      const incomingDate = input.eventDate ?? "1970-01-01";
      if (input.preferAuthoritativeStatus || incomingDate >= record.latestEventDate) {
        if (input.status) {
          record.status = input.status;
        }
        if (input.franchiseId !== undefined) {
          record.currentFranchiseId = input.franchiseId;
        }
        if (cleanHandle.length > 0 && !cleanHandle.includes("(")) {
          record.currentHandle = cleanHandle;
        }
        if (incomingDate > record.latestEventDate) {
          record.latestEventDate = incomingDate;
        }
      }
    }

    this.registerAliasIndex(record, cleanHandle, "handle");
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
    const slugNorm = normalizeAliasKey(slug);
    const record = this.bySlugNorm.get(slugNorm);
    if (!record) {
      return;
    }
    this.registerAliasIndex(record, alias, aliasType);
  }

  public findBySlugOrAlias(raw: string): PlayerRecord | null {
    const norm = normalizeAliasKey(raw);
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

  public all(): PlayerRecord[] {
    return [...this.bySlugNorm.values()];
  }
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

function expandIntervalToSeasons(joinedDate: string | null, leftDate: string | null): string[] {
  if (!joinedDate) {
    return [];
  }
  const effectiveEnd = leftDate ?? "2026-12-31";
  const matched: string[] = [];
  for (const season of PEL_SEASON_WINDOWS) {
    if (joinedDate <= season.end && effectiveEnd >= season.start) {
      matched.push(season.code);
    }
  }
  return matched;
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
  counts: {
    franchises: number;
    teamIdentities: number;
    players: number;
    playerAliases: number;
    transfers: number;
    transfersWithFee: number;
    topBidTransfers: number;
    seasonRosters: number;
    esportsDocs: number;
  };
  topBidsPreview: Array<{
    transferDate: string;
    seasonCode: string;
    playerHandle: string;
    toFranchiseCode: string;
    feeCny: number;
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
    `- **覆盖范围**：PEL 战队页 \`${params.teamPagesFetched}\` 页（缺失 \`${params.teamPagesMissing.length}\` 页），月度转会页 \`${params.monthlyPagesFetched}\` 页（共扫描 \`${params.totalTransferRowsScanned}\` 条 \`{{Transfer Row}}\`）`,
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
    `- **含真实转会费记录数（\`fee_cny IS NOT NULL\`）**：\`${params.counts.transfersWithFee}\``,
  );
  lines.push(
    `- **自动标记标王记录数（\`is_top_bid = true\`）**：\`${params.counts.topBidTransfers}\``,
  );
  lines.push("");
  if (params.topBidsPreview.length > 0) {
    lines.push("| 日期 | 赛季 | 选手 | 目的俱乐部 | 转会费 (CNY) |");
    lines.push("| :--- | :--- | :--- | :---: | :---: |");
    for (const bid of params.topBidsPreview) {
      lines.push(
        `| ${bid.transferDate} | ${bid.seasonCode} | ${bid.playerHandle} | ${bid.toFranchiseCode} | ¥${bid.feeCny.toLocaleString("en-US")} |`,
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

async function main(): Promise<void> {
  const { forceRefresh, limitMonths } = parseCliArgs(process.argv.slice(2));
  console.log(
    `[ingest-pel] Starting PEL ETL (refresh=${forceRefresh}, limitMonths=${limitMonths ?? "all"})...`,
  );

  // 1. Ensure 20 full-color team SVG crests exist in apps/web/public/logos/teams/
  const logoFiles = await generateAllTeamLogos(REPO_ROOT);
  console.log(`[ingest-pel] Ensured ${logoFiles.length} team SVG crests.`);

  // 2. Fetch 20 PEL team pages + Transfers Navbox + 2021-2026 monthly transfer pages
  const client = new LiquipediaEtlClient({ cacheDir: CACHE_DIR, forceRefresh });
  const teamTitles = PEL_FRANCHISES.map((f) => f.liquipediaPage);
  console.log(`[ingest-pel] Fetching ${teamTitles.length} PEL franchise pages (batched)...`);
  const teamPages = await client.fetchPagesBatch(teamTitles);
  const teamPageByTitle = new Map<string, FetchedWikiPage>();
  const teamPagesMissing: string[] = [];
  for (const page of teamPages) {
    teamPageByTitle.set(page.requestedTitle, page);
    if (page.missing) {
      teamPagesMissing.push(page.requestedTitle);
    }
  }

  console.log('[ingest-pel] Fetching "Template:Transfers Navbox"...');
  const navboxPage = await client.fetchPage("Template:Transfers Navbox");
  const allMonthlyPages = extractMonthlyTransferPagesFromNavbox(navboxPage.wikitext);
  const targetMonthlyPages = selectTargetMonthlyPages(allMonthlyPages, limitMonths);
  console.log(
    `[ingest-pel] Fetching ${targetMonthlyPages.length} monthly transfer pages (2021-2026 PEL windows)...`,
  );
  const monthlyPages = await client.fetchPagesBatch(targetMonthlyPages);

  // 3. Parse team pages & monthly transfer pages
  const franchiseMatcher = createFranchiseMatcher(PEL_FRANCHISES);
  const playerRegistry = new PlayerRegistry();
  const franchiseFoundedDates = new Map<string, string | null>();
  const franchiseChampionships = new Map<string, ParsedChampionship[]>();
  const allTimelineFees: ParsedTimelineFeeTransfer[] = [];
  const allTimelineDocs: Array<{ franchiseId: string; doc: ParsedTimelineDoc }> = [];
  const allSquadMembers: Array<{ franchiseId: string; member: ParsedSquadMember }> = [];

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

    for (const member of parsed.squadMembers) {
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

  for (const ev of allTransferEvents) {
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
      ev.fromFranchiseId ?? "none",
      ev.toFranchiseId ?? "none",
      ev.transferType,
    ]);

    if (!transferMap.has(sourceKey)) {
      const row: NewTransfer = {
        sourceKey,
        playerId: player.id,
        fromFranchiseId: ev.fromFranchiseId,
        toFranchiseId: ev.toFranchiseId,
        transferDate: ev.transferDate,
        rawDateText: ev.rawDateText,
        datePrecision: ev.datePrecision,
        seasonCode: ev.seasonCode,
        windowType: ev.windowType,
        transferType: ev.transferType,
        roleFrom: ev.roleFrom,
        roleTo: ev.roleTo,
        feeCny: null,
        isTopBid: false,
        sourceUrl: ev.sourceUrl,
        sourcePage: ev.sourcePage,
        notes: ev.notes,
      };
      transferMap.set(sourceKey, row);
      transferLookupList.push(row);
    }
  }

  // 4. Cross-match team timeline transfer fees onto transfers (or supplement missing fee edges)
  for (const feeEv of allTimelineFees) {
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
      bestMatch.feeCny = feeEv.feeCny;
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
          transferDate: feeEv.transferDate,
          rawDateText: feeEv.rawDateText,
          datePrecision: feeEv.datePrecision,
          seasonCode: feeEv.seasonCode,
          windowType: feeEv.windowType,
          transferType: feeEv.windowType === "draft" ? "draft" : "permanent",
          roleFrom: null,
          roleTo: null,
          feeCny: feeEv.feeCny,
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

  // 5. Mark Top Bids (`isTopBid = true`): max fee per (seasonCode, windowType) OR feeCny >= 3,000,000
  const maxFeeByBucket = new Map<string, number>();
  for (const tr of transferMap.values()) {
    if (tr.feeCny !== null && tr.feeCny !== undefined && tr.feeCny > 0) {
      const bucket = `${tr.seasonCode}::${tr.windowType}`;
      const prev = maxFeeByBucket.get(bucket) ?? 0;
      if (tr.feeCny > prev) {
        maxFeeByBucket.set(bucket, tr.feeCny);
      }
    }
  }
  for (const tr of transferMap.values()) {
    if (tr.feeCny !== null && tr.feeCny !== undefined && tr.feeCny > 0) {
      const bucket = `${tr.seasonCode}::${tr.windowType}`;
      const bucketMax = maxFeeByBucket.get(bucket) ?? 0;
      if (tr.feeCny >= TOP_BID_ABSOLUTE_THRESHOLD_CNY || tr.feeCny === bucketMax) {
        tr.isTopBid = true;
      }
    }
  }

  // 6. Apply curated manual aliases (100% verified only)
  const manualAliases = await loadManualAliases();
  for (const entry of manualAliases) {
    for (const item of entry.aliases) {
      playerRegistry.addManualAlias(entry.liquipediaSlug, item.alias, item.aliasType);
    }
  }

  // 7. Build Franchises, Team Identities, Players, Player Aliases, Season Rosters, Esports Docs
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
      isActive: f.isActive,
    })),
  );

  const franchiseById = new Map(PEL_FRANCHISES.map((f) => [f.id, f]));

  const playerRows: NewPlayer[] = playerRegistry.all().map((p) => ({
    id: p.id,
    liquipediaSlug: p.liquipediaSlug,
    currentHandle: p.currentHandle,
    realNameZh: p.realNameZh,
    realNamePinyin: p.realNamePinyin,
    nationality: p.nationality,
    primaryRole: p.primaryRole,
    status: p.status,
    currentFranchiseId: p.currentFranchiseId,
  }));

  const aliasMap = new Map<string, NewPlayerAlias>();
  for (const p of playerRegistry.all()) {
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
  const transferRows = [...transferMap.values()];

  // Build season_rosters from squad intervals + transfer arrivals
  const rosterMap = new Map<string, NewSeasonRoster>();
  const franchiseActiveSeasons = new Map<string, Set<string>>();
  const markFranchiseSeason = (franchiseId: string, seasonCode: string): void => {
    const set = franchiseActiveSeasons.get(franchiseId) ?? new Set<string>();
    set.add(seasonCode);
    franchiseActiveSeasons.set(franchiseId, set);
  };

  for (const { franchiseId, member } of allSquadMembers) {
    const player = playerRegistry.findBySlugOrAlias(member.liquipediaSlug);
    if (!player) {
      continue;
    }
    const seasons = expandIntervalToSeasons(member.joinedDate, member.leftDate);
    for (const seasonCode of seasons) {
      markFranchiseSeason(franchiseId, seasonCode);
      const key = `${franchiseId}::${player.id}::${seasonCode}`;
      if (!rosterMap.has(key)) {
        rosterMap.set(key, {
          franchiseId,
          playerId: player.id,
          seasonCode,
          role: member.role,
          joinedDate: member.joinedDate,
          leftDate: member.leftDate,
        });
      }
    }
  }

  for (const tr of transferRows) {
    if (tr.fromFranchiseId) {
      markFranchiseSeason(tr.fromFranchiseId, tr.seasonCode);
    }
    if (tr.toFranchiseId) {
      markFranchiseSeason(tr.toFranchiseId, tr.seasonCode);
      const key = `${tr.toFranchiseId}::${tr.playerId}::${tr.seasonCode}`;
      if (!rosterMap.has(key)) {
        const player = playerRegistry.all().find((p) => p.id === tr.playerId);
        rosterMap.set(key, {
          franchiseId: tr.toFranchiseId,
          playerId: tr.playerId,
          seasonCode: tr.seasonCode,
          role: player?.primaryRole ?? "player",
          joinedDate: tr.transferDate,
          leftDate: null,
        });
      }
    }
  }
  const rosterRows = [...rosterMap.values()];

  // Build team_identities combining observed seasons & Infobox championships
  const identityMap = new Map<string, NewTeamIdentity>();
  for (const franchise of PEL_FRANCHISES) {
    const seasons = franchiseActiveSeasons.get(franchise.id) ?? new Set<string>();
    const champs = franchiseChampionships.get(franchise.id) ?? [];
    const champBySeason = new Map<string, ParsedChampionship>();
    for (const champ of champs) {
      seasons.add(champ.seasonCode);
      champBySeason.set(champ.seasonCode, champ);
    }
    if (seasons.size === 0) {
      seasons.add("2025-Spring");
    }

    for (const seasonCode of seasons) {
      const champ = champBySeason.get(seasonCode);
      const key = `${franchise.id}::${seasonCode}`;
      identityMap.set(key, {
        franchiseId: franchise.id,
        seasonCode,
        displayNameZh: franchise.canonicalNameZh,
        displayNameEn: franchise.canonicalNameEn,
        homeCity: franchise.homeCity,
        isChampion: Boolean(champ),
        championshipTitle: champ?.championshipTitle ?? null,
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
      if (matched) {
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

  const playerById = new Map(playerRegistry.all().map((p) => [p.id, p]));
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
    const title = `${tr.seasonCode} ${player.currentHandle} 转会 ${toClub.canonicalNameZh}${bidLabel}`;
    const content = `${tr.transferDate}，选手 ${player.currentHandle}${player.realNameZh ? `（${player.realNameZh}）` : ""} ${fromText}加盟 ${toClub.canonicalNameZh}（${toClub.canonicalNameEn}），转会费人民币 ¥${tr.feeCny.toLocaleString("en-US")} 元${tr.isTopBid ? "，成为当期标王" : ""}。${tr.notes ? ` 备注：${tr.notes}` : ""}`;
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

  // 8. Transactional idempotent upsert across all 7 tables
  console.log(
    `[ingest-pel] Upserting into PostgreSQL: franchises=${franchiseRows.length}, identities=${teamIdentityRows.length}, players=${playerRows.length}, aliases=${aliasRows.length}, transfers=${transferRows.length}, rosters=${rosterRows.length}, docs=${docRows.length}`,
  );

  await db.transaction(async (tx) => {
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

    for (const chunk of chunkArray(teamIdentityRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(teamIdentities)
        .values(chunk)
        .onConflictDoUpdate({
          target: [teamIdentities.franchiseId, teamIdentities.seasonCode],
          set: {
            displayNameZh: sql`excluded.display_name_zh`,
            displayNameEn: sql`excluded.display_name_en`,
            homeCity: sql`excluded.home_city`,
            isChampion: sql`excluded.is_champion`,
            championshipTitle: sql`excluded.championship_title`,
          },
        });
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
          },
        });
    }

    for (const chunk of chunkArray(aliasRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(playerAliases)
        .values(chunk)
        .onConflictDoUpdate({
          target: [playerAliases.playerId, playerAliases.aliasNormalized],
          set: {
            alias: sql`excluded.alias`,
            aliasType: sql`excluded.alias_type`,
          },
        });
    }

    for (const chunk of chunkArray(transferRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(transfers)
        .values(chunk)
        .onConflictDoUpdate({
          target: transfers.sourceKey,
          set: {
            playerId: sql`excluded.player_id`,
            fromFranchiseId: sql`excluded.from_franchise_id`,
            toFranchiseId: sql`excluded.to_franchise_id`,
            transferDate: sql`excluded.transfer_date`,
            rawDateText: sql`excluded.raw_date_text`,
            datePrecision: sql`excluded.date_precision`,
            seasonCode: sql`excluded.season_code`,
            windowType: sql`excluded.window_type`,
            transferType: sql`excluded.transfer_type`,
            roleFrom: sql`excluded.role_from`,
            roleTo: sql`excluded.role_to`,
            feeCny: sql`excluded.fee_cny`,
            isTopBid: sql`excluded.is_top_bid`,
            sourceUrl: sql`excluded.source_url`,
            sourcePage: sql`excluded.source_page`,
            notes: sql`excluded.notes`,
          },
        });
    }

    for (const chunk of chunkArray(rosterRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(seasonRosters)
        .values(chunk)
        .onConflictDoUpdate({
          target: [seasonRosters.franchiseId, seasonRosters.playerId, seasonRosters.seasonCode],
          set: {
            role: sql`excluded.role`,
            joinedDate: sql`excluded.joined_date`,
            leftDate: sql`excluded.left_date`,
          },
        });
    }

    for (const chunk of chunkArray(docRows, UPSERT_CHUNK_SIZE)) {
      await tx
        .insert(esportsDocs)
        .values(chunk)
        .onConflictDoUpdate({
          target: esportsDocs.sourceKey,
          set: {
            title: sql`excluded.title`,
            docType: sql`excluded.doc_type`,
            seasonCode: sql`excluded.season_code`,
            relatedPlayerIds: sql`excluded.related_player_ids`,
            relatedFranchiseIds: sql`excluded.related_franchise_ids`,
            content: sql`excluded.content`,
            segmentedContent: sql`excluded.segmented_content`,
            sourceUrl: sql`excluded.source_url`,
            publishedAt: sql`excluded.published_at`,
          },
        });
    }
  });

  // 9. Query authoritative post-ingest counts from DB and write scripts/ingest-report.md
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
    db.execute<{ with_fee: string; top_bids: string }>(sql`
      SELECT
        COUNT(*) FILTER (WHERE fee_cny IS NOT NULL) AS with_fee,
        COUNT(*) FILTER (WHERE is_top_bid = true) AS top_bids
      FROM transfers
    `),
  ]);

  const topBidsPreview = transferRows
    .filter((tr) => tr.isTopBid && tr.feeCny !== null && tr.feeCny !== undefined)
    .sort((a, b) => (b.feeCny ?? 0) - (a.feeCny ?? 0))
    .slice(0, 15)
    .map((tr) => ({
      transferDate: tr.transferDate,
      seasonCode: tr.seasonCode,
      playerHandle: playerById.get(tr.playerId)?.currentHandle ?? tr.playerId,
      toFranchiseCode:
        (tr.toFranchiseId ? franchiseById.get(tr.toFranchiseId)?.canonicalCode : null) ?? "-",
      feeCny: tr.feeCny ?? 0,
    }));

  const unmatchedTop15 = [...unmatchedTeamCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([rawTeam, countVal]) => ({ rawTeam, count: countVal }));

  const report = buildIngestReport({
    generatedAt: new Date().toISOString(),
    networkRequests: client.networkRequestCount,
    cacheHits: client.cacheHitCount,
    teamPagesFetched: teamPages.length,
    teamPagesMissing,
    monthlyPagesFetched: monthlyPages.length,
    totalTransferRowsScanned,
    counts: {
      franchises: Number(franchisesCount[0]?.value ?? 0),
      teamIdentities: Number(identitiesCount[0]?.value ?? 0),
      players: Number(playersCount[0]?.value ?? 0),
      playerAliases: Number(aliasesCount[0]?.value ?? 0),
      transfers: Number(transfersCount[0]?.value ?? 0),
      transfersWithFee: Number(feeStats.rows[0]?.with_fee ?? 0),
      topBidTransfers: Number(feeStats.rows[0]?.top_bids ?? 0),
      seasonRosters: Number(rostersCount[0]?.value ?? 0),
      esportsDocs: Number(docsCount[0]?.value ?? 0),
    },
    topBidsPreview,
    unmatchedTop15,
  });

  await writeFile(REPORT_PATH, report, "utf-8");
  console.log(`[ingest-pel] Complete! Report written to ${REPORT_PATH}`);
}

main()
  .catch((err: unknown) => {
    console.error("[ingest-pel] Fatal error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
