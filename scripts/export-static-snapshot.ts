import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeDb,
  db,
  franchises,
  getPlayerProfileById,
  getTeammateGraphData,
  getTeamProfileById,
  getTransferGraphData,
  playerAliases,
  players,
  teamIdentities,
  transfers,
} from "@pel/db";
import {
  compareSeasonCodes,
  type FranchiseSummary,
  type PersonRole,
  type PlayerProfileResponse,
  PlayerProfileResponseSchema,
  TeammateGraphResponseSchema,
  type TeamProfileResponse,
  TeamProfileResponseSchema,
  TransferGraphResponseSchema,
} from "@pel/shared";
import { desc, eq } from "drizzle-orm";

export interface StaticSearchPlayerRecord {
  readonly id: string;
  readonly handle: string;
  readonly realNameZh: string | null;
  readonly realNamePinyin: string | null;
  readonly liquipediaSlug: string;
  readonly primaryRole: PersonRole;
  readonly currentFranchiseId: string | null;
  readonly avatarUrl: string | null;
  readonly hasTopBid: boolean;
  readonly maxTopBidFeeCny: number;
  readonly aliases: readonly string[];
}

export interface StaticSearchFranchiseRecord {
  readonly id: string;
  readonly canonicalCode: string;
  readonly canonicalNameZh: string;
  readonly canonicalNameEn: string;
  readonly logoUrl: string;
  readonly brandColor: string;
  readonly homeCity: string | null;
  readonly isActive: boolean;
  readonly aliases: readonly string[];
}

export interface StaticSearchIndex {
  readonly generatedAt: string;
  readonly players: readonly StaticSearchPlayerRecord[];
  readonly franchises: readonly StaticSearchFranchiseRecord[];
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const PUBLIC_DATA_DIR = path.join(REPO_ROOT, "apps", "web", "public", "data");
const SNAPSHOT_DIR = path.join(REPO_ROOT, "apps", "web", "src", "data", "snapshot");

async function writeJson(filePath: string, data: unknown): Promise<number> {
  const json = JSON.stringify(data);
  await writeFile(filePath, json, "utf8");
  return Buffer.byteLength(json, "utf8");
}

async function main(): Promise<void> {
  await mkdir(PUBLIC_DATA_DIR, { recursive: true });
  await mkdir(SNAPSHOT_DIR, { recursive: true });

  console.log("[snapshot] Exporting transfer & teammate graphs from PostgreSQL...");
  const [rawTransfers, rawTeammates] = await Promise.all([
    getTransferGraphData(),
    getTeammateGraphData(),
  ]);

  const transferGraph = TransferGraphResponseSchema.parse(rawTransfers);
  const teammateGraph = TeammateGraphResponseSchema.parse(rawTeammates);

  console.log("[snapshot] Exporting search index...");
  const [allPlayers, allAliases, allFranchises, allIdentities, topBidRows] = await Promise.all([
    db.select().from(players),
    db.select().from(playerAliases),
    db.select().from(franchises),
    db.select().from(teamIdentities),
    db
      .select({ playerId: transfers.playerId, feeCny: transfers.feeCny })
      .from(transfers)
      .where(eq(transfers.isTopBid, true))
      .orderBy(desc(transfers.feeCny)),
  ]);

  const identitiesByFranchise = new Map<
    string,
    Array<{ seasonCode: string; homeCity: string | null }>
  >();
  for (const row of allIdentities) {
    const list = identitiesByFranchise.get(row.franchiseId) ?? [];
    list.push({ seasonCode: row.seasonCode, homeCity: row.homeCity });
    identitiesByFranchise.set(row.franchiseId, list);
  }

  const homeCityByFranchise = new Map<string, string | null>();
  for (const [fId, list] of identitiesByFranchise.entries()) {
    list.sort((a, b) => compareSeasonCodes(b.seasonCode, a.seasonCode));
    const latest = list.find((item) => item.homeCity !== null && item.homeCity.length > 0);
    homeCityByFranchise.set(fId, latest?.homeCity ?? null);
  }

  const aliasesByPlayer = new Map<string, string[]>();
  for (const row of allAliases) {
    const list = aliasesByPlayer.get(row.playerId) ?? [];
    if (!list.includes(row.alias)) {
      list.push(row.alias);
    }
    aliasesByPlayer.set(row.playerId, list);
  }

  const maxTopBidByPlayer = new Map<string, number>();
  for (const row of topBidRows) {
    const prev = maxTopBidByPlayer.get(row.playerId) ?? -1;
    const fee = row.feeCny ?? 0;
    if (fee > prev) {
      maxTopBidByPlayer.set(row.playerId, fee);
    }
  }

  const franchiseSummaryOrder = new Map<string, number>(
    transferGraph.franchises.map((f, idx) => [f.id, idx]),
  );

  const searchFranchises: StaticSearchFranchiseRecord[] = [...allFranchises]
    .sort((a, b) => {
      const oa = franchiseSummaryOrder.get(a.id) ?? 999;
      const ob = franchiseSummaryOrder.get(b.id) ?? 999;
      return oa !== ob ? oa - ob : a.canonicalCode.localeCompare(b.canonicalCode);
    })
    .map((f) => ({
      id: f.id,
      canonicalCode: f.canonicalCode,
      canonicalNameZh: f.canonicalNameZh,
      canonicalNameEn: f.canonicalNameEn,
      logoUrl: f.logoUrl,
      brandColor: f.brandColor,
      homeCity: homeCityByFranchise.get(f.id) ?? null,
      isActive: f.isActive,
      aliases: f.liquipediaAliases,
    }));

  const searchPlayers: StaticSearchPlayerRecord[] = [...allPlayers]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((p) => {
      const maxFee = maxTopBidByPlayer.get(p.id);
      return {
        id: p.id,
        handle: p.currentHandle,
        realNameZh: p.realNameZh ?? null,
        realNamePinyin: p.realNamePinyin ?? null,
        liquipediaSlug: p.liquipediaSlug,
        primaryRole: p.primaryRole,
        currentFranchiseId: p.currentFranchiseId ?? null,
        avatarUrl: p.avatarUrl ?? null,
        hasTopBid: maxFee !== undefined,
        maxTopBidFeeCny: maxFee ?? 0,
        aliases: aliasesByPlayer.get(p.id) ?? [],
      };
    });

  const searchIndex: StaticSearchIndex = {
    generatedAt: new Date().toISOString(),
    players: searchPlayers,
    franchises: searchFranchises,
  };

  console.log(
    `[snapshot] Exporting ${allPlayers.length} player profiles & ${allFranchises.length} team profiles...`,
  );
  const playerProfiles: Record<string, PlayerProfileResponse> = {};
  for (const p of [...allPlayers].sort((a, b) => a.id.localeCompare(b.id))) {
    const profile = await getPlayerProfileById(p.id);
    if (profile) {
      playerProfiles[p.id] = PlayerProfileResponseSchema.parse(profile);
    }
  }

  const teamProfiles: Record<string, TeamProfileResponse> = {};
  for (const f of [...allFranchises].sort((a, b) => a.id.localeCompare(b.id))) {
    const profile = await getTeamProfileById(f.id);
    if (profile) {
      teamProfiles[f.id] = TeamProfileResponseSchema.parse(profile);
    }
  }

  // Ensure FranchiseSummary type stays referenced cleanly
  const _checkSummary: FranchiseSummary | undefined = transferGraph.franchises[0];
  void _checkSummary;

  const [b1, b2, b3, b4, b5] = await Promise.all([
    writeJson(path.join(PUBLIC_DATA_DIR, "transfers.json"), transferGraph),
    writeJson(path.join(PUBLIC_DATA_DIR, "teammates.json"), teammateGraph),
    writeJson(path.join(PUBLIC_DATA_DIR, "search-index.json"), searchIndex),
    writeJson(path.join(SNAPSHOT_DIR, "player-profiles.json"), playerProfiles),
    writeJson(path.join(SNAPSHOT_DIR, "team-profiles.json"), teamProfiles),
  ]);

  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  console.log("[snapshot] Export complete:");
  console.log(
    `  - public/data/transfers.json         : ${kb(b1)} (${transferGraph.transfers.length} transfers, ${transferGraph.franchises.length} franchises)`,
  );
  console.log(
    `  - public/data/teammates.json         : ${kb(b2)} (${teammateGraph.nodes.length} nodes, ${teammateGraph.edges.length} edges)`,
  );
  console.log(
    `  - public/data/search-index.json      : ${kb(b3)} (${searchPlayers.length} players, ${searchFranchises.length} franchises)`,
  );
  console.log(
    `  - src/data/snapshot/player-profiles  : ${kb(b4)} (${Object.keys(playerProfiles).length} profiles)`,
  );
  console.log(
    `  - src/data/snapshot/team-profiles    : ${kb(b5)} (${Object.keys(teamProfiles).length} profiles)`,
  );
}

main()
  .catch((err: unknown) => {
    console.error("[snapshot] Failed to export static snapshot:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
