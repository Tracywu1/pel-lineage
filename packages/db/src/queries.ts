import {
  compareSeasonCodes,
  type EntitySearchFranchiseHit,
  type EntitySearchItem,
  type EntitySearchPlayerHit,
  type EntitySearchResult,
  type FranchiseSummary,
  formatSeasonLabel,
  type GraphFranchise,
  type GraphPlayer,
  type GraphSeason,
  type GraphTeamIdentity,
  type GraphTransfer,
  isOfficialPelSeasonCode,
  OFFICIAL_PEL_SEASONS,
  type PlayerProfileResponse,
  type PlayerTransferItem,
  type SeasonTeammatesGroup,
  type TeamChampionshipItem,
  type TeammateGraphEdge,
  type TeammateGraphNode,
  type TeammateGraphResponse,
  type TeammateSharedStint,
  type TeamProfileResponse,
  type TeamRosterMember,
  type TeamTransferItem,
  type TransferGraphResponse,
} from "@pel/shared";
import { and, asc, desc, eq, ilike, inArray, ne, or } from "drizzle-orm";
import { db } from "./client.js";
import {
  type Franchise,
  franchises,
  playerAliases,
  players,
  seasonRosters,
  type TeamIdentity,
  teamIdentities,
  transfers,
} from "./schema.js";

const CANONICAL_FRANCHISE_ORDER: ReadonlyMap<string, number> = new Map(
  [
    "nv",
    "4am",
    "tc",
    "tt",
    "wbg",
    "jdg",
    "tec",
    "tianba",
    "ste",
    "kone",
    "ag",
    "lgd",
    "rsg",
    "tjb",
    "st",
    "rw",
    "ksg",
    "act",
    "jt",
    "pai",
  ].map((id, idx) => [id, idx]),
);

function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function normalizeSearchKey(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "");
}

function deriveLatestHomeCityMap(identities: readonly TeamIdentity[]): Map<string, string | null> {
  const grouped = new Map<string, TeamIdentity[]>();
  for (const row of identities) {
    const list = grouped.get(row.franchiseId) ?? [];
    list.push(row);
    grouped.set(row.franchiseId, list);
  }

  const cityMap = new Map<string, string | null>();
  for (const [franchiseId, list] of grouped.entries()) {
    list.sort((a, b) => compareSeasonCodes(b.seasonCode, a.seasonCode));
    const latestWithCity = list.find((item) => item.homeCity !== null && item.homeCity.length > 0);
    cityMap.set(franchiseId, latestWithCity?.homeCity ?? null);
  }
  return cityMap;
}

function toFranchiseSummary(
  row: Franchise,
  homeCityMap: ReadonlyMap<string, string | null>,
): FranchiseSummary {
  return {
    id: row.id,
    canonicalCode: row.canonicalCode,
    canonicalNameZh: row.canonicalNameZh,
    canonicalNameEn: row.canonicalNameEn,
    logoUrl: row.logoUrl,
    brandColor: row.brandColor,
    homeCity: homeCityMap.get(row.id) ?? null,
    isActive: row.isActive,
  };
}

function compareFranchises(a: Franchise, b: Franchise): number {
  const orderA = CANONICAL_FRANCHISE_ORDER.get(a.id) ?? 999;
  const orderB = CANONICAL_FRANCHISE_ORDER.get(b.id) ?? 999;
  if (orderA !== orderB) {
    return orderA - orderB;
  }
  return a.canonicalCode.localeCompare(b.canonicalCode);
}

/**
 * 1. Full transfer graph dataset powering the Canvas2D timeline arena.
 */
export async function getTransferGraphData(): Promise<TransferGraphResponse> {
  const [franchiseRows, identityRows, playerRows, transferRows] = await Promise.all([
    db.select().from(franchises),
    db.select().from(teamIdentities),
    db.select().from(players).orderBy(asc(players.currentHandle)),
    db.select().from(transfers).orderBy(asc(transfers.transferDate), asc(transfers.id)),
  ]);

  const homeCityMap = deriveLatestHomeCityMap(identityRows);
  const sortedFranchises = [...franchiseRows].sort(compareFranchises);

  const graphFranchises: GraphFranchise[] = sortedFranchises.map((row) => ({
    ...toFranchiseSummary(row, homeCityMap),
    liquipediaPage: row.liquipediaPage,
    foundedDate: row.foundedDate ?? null,
  }));

  const graphIdentities: GraphTeamIdentity[] = [...identityRows]
    .sort((a, b) => {
      const seasonCmp = compareSeasonCodes(a.seasonCode, b.seasonCode);
      return seasonCmp !== 0 ? seasonCmp : a.franchiseId.localeCompare(b.franchiseId);
    })
    .map((row) => ({
      id: row.id,
      franchiseId: row.franchiseId,
      seasonCode: row.seasonCode,
      displayNameZh: row.displayNameZh,
      displayNameEn: row.displayNameEn,
      homeCity: row.homeCity ?? null,
      isChampion: row.isChampion,
      championshipTitle: row.championshipTitle ?? null,
    }));

  const graphSeasons: GraphSeason[] = OFFICIAL_PEL_SEASONS.map((season) => ({
    code: season.code,
    label: season.label,
    year: season.year,
    order: season.order,
  }));

  const graphPlayers: GraphPlayer[] = playerRows.map((row) => ({
    id: row.id,
    liquipediaSlug: row.liquipediaSlug,
    currentHandle: row.currentHandle,
    realNameZh: row.realNameZh ?? null,
    realNamePinyin: row.realNamePinyin ?? null,
    nationality: row.nationality,
    primaryRole: row.primaryRole,
    status: row.status,
    currentFranchiseId: row.currentFranchiseId ?? null,
    avatarUrl: row.avatarUrl ?? null,
  }));

  const graphTransfers: GraphTransfer[] = transferRows.map((row) => ({
    id: row.id,
    playerId: row.playerId,
    fromFranchiseId: row.fromFranchiseId ?? null,
    toFranchiseId: row.toFranchiseId ?? null,
    fromExternalTeam: row.fromExternalTeam ?? null,
    toExternalTeam: row.toExternalTeam ?? null,
    transferDate: row.transferDate,
    rawDateText: row.rawDateText,
    datePrecision: row.datePrecision,
    seasonCode: row.seasonCode,
    windowType: row.windowType,
    transferType: row.transferType,
    roleFrom: row.roleFrom ?? null,
    roleTo: row.roleTo ?? null,
    feeCny: row.feeCny ?? null,
    feeSource: row.feeSource ?? "undisclosed",
    feeSourceNote: row.feeSourceNote ?? null,
    isTopBid: row.isTopBid,
    sourceUrl: row.sourceUrl ?? null,
    notes: row.notes ?? null,
  }));

  return {
    franchises: graphFranchises,
    teamIdentities: graphIdentities,
    seasons: graphSeasons,
    players: graphPlayers,
    transfers: graphTransfers,
  };
}

/**
 * 2. Player profile with aliases, full transfer history, and season-grouped teammates.
 */
export async function getPlayerProfileById(
  playerId: string,
): Promise<PlayerProfileResponse | null> {
  const [playerRow] = await db.select().from(players).where(eq(players.id, playerId)).limit(1);
  if (!playerRow) {
    return null;
  }

  const [aliasRows, playerTransferRows, playerRosterRows, allFranchiseRows, allIdentityRows] =
    await Promise.all([
      db
        .select()
        .from(playerAliases)
        .where(eq(playerAliases.playerId, playerId))
        .orderBy(asc(playerAliases.aliasType), asc(playerAliases.alias)),
      db
        .select()
        .from(transfers)
        .where(eq(transfers.playerId, playerId))
        .orderBy(desc(transfers.transferDate), desc(transfers.id)),
      db.select().from(seasonRosters).where(eq(seasonRosters.playerId, playerId)),
      db.select().from(franchises),
      db.select().from(teamIdentities),
    ]);

  const homeCityMap = deriveLatestHomeCityMap(allIdentityRows);
  const franchiseSummaryMap = new Map<string, FranchiseSummary>(
    allFranchiseRows.map((row) => [row.id, toFranchiseSummary(row, homeCityMap)]),
  );

  const enrichedTransfers: PlayerTransferItem[] = playerTransferRows.map((row) => ({
    id: row.id,
    playerId: row.playerId,
    fromFranchiseId: row.fromFranchiseId ?? null,
    toFranchiseId: row.toFranchiseId ?? null,
    fromExternalTeam: row.fromExternalTeam ?? null,
    toExternalTeam: row.toExternalTeam ?? null,
    transferDate: row.transferDate,
    rawDateText: row.rawDateText,
    datePrecision: row.datePrecision,
    seasonCode: row.seasonCode,
    windowType: row.windowType,
    transferType: row.transferType,
    roleFrom: row.roleFrom ?? null,
    roleTo: row.roleTo ?? null,
    feeCny: row.feeCny ?? null,
    feeSource: row.feeSource ?? "undisclosed",
    feeSourceNote: row.feeSourceNote ?? null,
    isTopBid: row.isTopBid,
    sourceUrl: row.sourceUrl ?? null,
    notes: row.notes ?? null,
    fromFranchise: row.fromFranchiseId
      ? (franchiseSummaryMap.get(row.fromFranchiseId) ?? null)
      : null,
    toFranchise: row.toFranchiseId ? (franchiseSummaryMap.get(row.toFranchiseId) ?? null) : null,
  }));

  // Build teammates grouped by (seasonCode, franchiseId) via season_rosters
  const teammatesBySeason: SeasonTeammatesGroup[] = [];
  if (playerRosterRows.length > 0) {
    const seasonCodes = [...new Set(playerRosterRows.map((r) => r.seasonCode))];
    const franchiseIds = [...new Set(playerRosterRows.map((r) => r.franchiseId))];
    const playerStintKeys = new Set(
      playerRosterRows.map((r) => `${r.seasonCode}::${r.franchiseId}`),
    );

    const candidateRosters = await db
      .select({
        franchiseId: seasonRosters.franchiseId,
        seasonCode: seasonRosters.seasonCode,
        role: seasonRosters.role,
        playerId: players.id,
        currentHandle: players.currentHandle,
        realNameZh: players.realNameZh,
        avatarUrl: players.avatarUrl,
      })
      .from(seasonRosters)
      .innerJoin(players, eq(seasonRosters.playerId, players.id))
      .where(
        and(
          inArray(seasonRosters.seasonCode, seasonCodes),
          inArray(seasonRosters.franchiseId, franchiseIds),
          ne(seasonRosters.playerId, playerId),
        ),
      );

    const grouped = new Map<
      string,
      {
        seasonCode: string;
        franchiseId: string;
        teammates: Map<
          string,
          {
            id: string;
            currentHandle: string;
            realNameZh: string | null;
            role: typeof playerRow.primaryRole;
            avatarUrl: string | null;
          }
        >;
      }
    >();

    for (const row of candidateRosters) {
      const key = `${row.seasonCode}::${row.franchiseId}`;
      if (!playerStintKeys.has(key)) {
        continue;
      }
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = {
          seasonCode: row.seasonCode,
          franchiseId: row.franchiseId,
          teammates: new Map(),
        };
        grouped.set(key, bucket);
      }
      if (!bucket.teammates.has(row.playerId)) {
        bucket.teammates.set(row.playerId, {
          id: row.playerId,
          currentHandle: row.currentHandle,
          realNameZh: row.realNameZh ?? null,
          role: row.role,
          avatarUrl: row.avatarUrl ?? null,
        });
      }
    }

    const sortedBuckets = [...grouped.values()].sort((a, b) => {
      const cmp = compareSeasonCodes(b.seasonCode, a.seasonCode);
      return cmp !== 0 ? cmp : a.franchiseId.localeCompare(b.franchiseId);
    });

    for (const bucket of sortedBuckets) {
      const franchise = franchiseSummaryMap.get(bucket.franchiseId);
      if (!franchise) {
        continue;
      }
      const teammates = [...bucket.teammates.values()].sort((a, b) => {
        if (a.role === "player" && b.role !== "player") {
          return -1;
        }
        if (a.role !== "player" && b.role === "player") {
          return 1;
        }
        return a.currentHandle.localeCompare(b.currentHandle);
      });
      teammatesBySeason.push({
        seasonCode: bucket.seasonCode,
        seasonLabel: formatSeasonLabel(bucket.seasonCode),
        franchise,
        teammates,
      });
    }
  }

  return {
    player: {
      id: playerRow.id,
      liquipediaSlug: playerRow.liquipediaSlug,
      currentHandle: playerRow.currentHandle,
      realNameZh: playerRow.realNameZh ?? null,
      realNamePinyin: playerRow.realNamePinyin ?? null,
      nationality: playerRow.nationality,
      primaryRole: playerRow.primaryRole,
      status: playerRow.status,
      currentFranchiseId: playerRow.currentFranchiseId ?? null,
      avatarUrl: playerRow.avatarUrl ?? null,
      currentFranchise: playerRow.currentFranchiseId
        ? (franchiseSummaryMap.get(playerRow.currentFranchiseId) ?? null)
        : null,
    },
    aliases: aliasRows.map((a) => ({
      id: a.id,
      alias: a.alias,
      aliasNormalized: a.aliasNormalized,
      aliasType: a.aliasType,
    })),
    transfers: enrichedTransfers,
    teammatesBySeason,
  };
}

/**
 * 3. Team (franchise) profile with seasonal identities, championships, current roster & transfers.
 */
export async function getTeamProfileById(franchiseId: string): Promise<TeamProfileResponse | null> {
  const [franchiseRow] = await db
    .select()
    .from(franchises)
    .where(eq(franchises.id, franchiseId))
    .limit(1);
  if (!franchiseRow) {
    return null;
  }

  const [allFranchiseRows, allIdentityRows, rosterPlayerRows, teamTransferRows] = await Promise.all(
    [
      db.select().from(franchises),
      db.select().from(teamIdentities),
      db
        .select()
        .from(players)
        .where(eq(players.currentFranchiseId, franchiseId))
        .orderBy(asc(players.primaryRole), asc(players.currentHandle)),
      db
        .select({
          transfer: transfers,
          playerId: players.id,
          playerHandle: players.currentHandle,
          playerRealNameZh: players.realNameZh,
          playerRole: players.primaryRole,
          playerAvatarUrl: players.avatarUrl,
        })
        .from(transfers)
        .innerJoin(players, eq(transfers.playerId, players.id))
        .where(
          or(eq(transfers.fromFranchiseId, franchiseId), eq(transfers.toFranchiseId, franchiseId)),
        )
        .orderBy(desc(transfers.transferDate), desc(transfers.id)),
    ],
  );

  const homeCityMap = deriveLatestHomeCityMap(allIdentityRows);
  const franchiseSummaryMap = new Map<string, FranchiseSummary>(
    allFranchiseRows.map((row) => [row.id, toFranchiseSummary(row, homeCityMap)]),
  );

  const teamIdentityList: GraphTeamIdentity[] = allIdentityRows
    .filter((row) => row.franchiseId === franchiseId)
    .sort((a, b) => compareSeasonCodes(b.seasonCode, a.seasonCode))
    .map((row) => ({
      id: row.id,
      franchiseId: row.franchiseId,
      seasonCode: row.seasonCode,
      displayNameZh: row.displayNameZh,
      displayNameEn: row.displayNameEn,
      homeCity: row.homeCity ?? null,
      isChampion: row.isChampion,
      championshipTitle: row.championshipTitle ?? null,
    }));

  const championships: TeamChampionshipItem[] = teamIdentityList
    .filter((row) => row.isChampion)
    .map((row) => ({
      seasonCode: row.seasonCode,
      seasonLabel: formatSeasonLabel(row.seasonCode),
      title: row.championshipTitle ?? `PEL ${formatSeasonLabel(row.seasonCode)} 冠军`,
      homeCity: row.homeCity,
    }));

  const currentRoster: TeamRosterMember[] = rosterPlayerRows.map((p) => ({
    id: p.id,
    currentHandle: p.currentHandle,
    realNameZh: p.realNameZh ?? null,
    realNamePinyin: p.realNamePinyin ?? null,
    primaryRole: p.primaryRole,
    status: p.status,
    avatarUrl: p.avatarUrl ?? null,
  }));

  const enrichedTransfers: TeamTransferItem[] = teamTransferRows.map((row) => {
    const tr = row.transfer;
    const isFrom = tr.fromFranchiseId === franchiseId;
    const isTo = tr.toFranchiseId === franchiseId;
    const direction: "in" | "out" | "internal" = isFrom && isTo ? "internal" : isTo ? "in" : "out";

    return {
      id: tr.id,
      playerId: tr.playerId,
      fromFranchiseId: tr.fromFranchiseId ?? null,
      toFranchiseId: tr.toFranchiseId ?? null,
      fromExternalTeam: tr.fromExternalTeam ?? null,
      toExternalTeam: tr.toExternalTeam ?? null,
      transferDate: tr.transferDate,
      rawDateText: tr.rawDateText,
      datePrecision: tr.datePrecision,
      seasonCode: tr.seasonCode,
      windowType: tr.windowType,
      transferType: tr.transferType,
      roleFrom: tr.roleFrom ?? null,
      roleTo: tr.roleTo ?? null,
      feeCny: tr.feeCny ?? null,
      feeSource: tr.feeSource ?? "undisclosed",
      feeSourceNote: tr.feeSourceNote ?? null,
      isTopBid: tr.isTopBid,
      sourceUrl: tr.sourceUrl ?? null,
      notes: tr.notes ?? null,
      direction,
      player: {
        id: row.playerId,
        currentHandle: row.playerHandle,
        realNameZh: row.playerRealNameZh ?? null,
        primaryRole: row.playerRole,
        avatarUrl: row.playerAvatarUrl ?? null,
      },
      fromFranchise: tr.fromFranchiseId
        ? (franchiseSummaryMap.get(tr.fromFranchiseId) ?? null)
        : null,
      toFranchise: tr.toFranchiseId ? (franchiseSummaryMap.get(tr.toFranchiseId) ?? null) : null,
    };
  });

  return {
    franchise: {
      ...toFranchiseSummary(franchiseRow, homeCityMap),
      liquipediaPage: franchiseRow.liquipediaPage,
      foundedDate: franchiseRow.foundedDate ?? null,
      liquipediaAliases: franchiseRow.liquipediaAliases,
    },
    identities: teamIdentityList,
    championships,
    currentRoster,
    transfers: enrichedTransfers,
  };
}

function scoreMatch(candidate: string | null | undefined, queryNorm: string): number {
  if (!candidate) {
    return 0;
  }
  const candNorm = normalizeSearchKey(candidate);
  if (candNorm.length === 0) {
    return 0;
  }
  if (candNorm === queryNorm) {
    return 100;
  }
  if (candNorm.startsWith(queryNorm)) {
    return 70;
  }
  if (candNorm.includes(queryNorm)) {
    return 40;
  }
  return 0;
}

/**
 * 4. Fast entity search across players, aliases, and franchises (powers Cmd+K bar).
 */
export async function searchPelEntities(
  rawQuery: string,
  rawLimit = 12,
): Promise<EntitySearchResult> {
  const query = rawQuery.trim();
  const limit = Math.max(1, Math.min(30, Math.floor(rawLimit)));

  const [allFranchiseRows, allIdentityRows, topBidPlayerRows] = await Promise.all([
    db.select().from(franchises),
    db.select().from(teamIdentities),
    db
      .select({
        playerId: transfers.playerId,
        feeCny: transfers.feeCny,
      })
      .from(transfers)
      .where(eq(transfers.isTopBid, true))
      .orderBy(desc(transfers.feeCny)),
  ]);

  const homeCityMap = deriveLatestHomeCityMap(allIdentityRows);
  const franchiseSummaryMap = new Map<string, FranchiseSummary>(
    allFranchiseRows.map((row) => [row.id, toFranchiseSummary(row, homeCityMap)]),
  );
  const topBidPlayerSet = new Set(topBidPlayerRows.map((r) => r.playerId));

  // When query is empty, return curated recommendations (QingZhi #1 + marquee players, Tianba #1 + active PEL clubs)
  if (query.length === 0) {
    const PINNED_FEATURED_PLAYER_ID = "p_qzz_754a3056";
    const PINNED_FEATURED_FRANCHISE_ID = "tianba";

    const featuredPlayerIds: string[] = [PINNED_FEATURED_PLAYER_ID];
    for (const row of topBidPlayerRows) {
      if (!featuredPlayerIds.includes(row.playerId)) {
        featuredPlayerIds.push(row.playerId);
      }
      if (featuredPlayerIds.length >= Math.min(6, limit)) {
        break;
      }
    }

    const featuredPlayers =
      featuredPlayerIds.length > 0
        ? await db.select().from(players).where(inArray(players.id, featuredPlayerIds))
        : [];
    const playerById = new Map(featuredPlayers.map((p) => [p.id, p]));

    const items: EntitySearchItem[] = [];
    for (const pid of featuredPlayerIds) {
      const p = playerById.get(pid);
      if (!p) {
        continue;
      }
      items.push({
        kind: "player",
        id: p.id,
        label: p.currentHandle,
        subtitle: p.realNameZh ?? p.realNamePinyin ?? null,
        matchedAlias: null,
        primaryRole: p.primaryRole,
        currentFranchise: p.currentFranchiseId
          ? (franchiseSummaryMap.get(p.currentFranchiseId) ?? null)
          : null,
        avatarUrl: p.avatarUrl ?? null,
        hasTopBid: topBidPlayerSet.has(p.id),
      });
    }

    const sortedFranchises = [...allFranchiseRows].sort((a, b) => {
      if (a.id === PINNED_FEATURED_FRANCHISE_ID && b.id !== PINNED_FEATURED_FRANCHISE_ID) {
        return -1;
      }
      if (b.id === PINNED_FEATURED_FRANCHISE_ID && a.id !== PINNED_FEATURED_FRANCHISE_ID) {
        return 1;
      }
      return compareFranchises(a, b);
    });
    for (const f of sortedFranchises) {
      if (items.length >= limit) {
        break;
      }
      items.push({
        kind: "franchise",
        id: f.id,
        label: f.canonicalNameZh,
        canonicalCode: f.canonicalCode,
        subtitle: f.canonicalNameEn,
        logoUrl: f.logoUrl,
        brandColor: f.brandColor,
        homeCity: homeCityMap.get(f.id) ?? null,
      });
    }

    return { query, items };
  }

  const queryNorm = normalizeSearchKey(query);
  const likePattern = `%${escapeLikePattern(query)}%`;
  const likeNormPattern = `%${escapeLikePattern(queryNorm)}%`;

  const scoreWithBonus = (candidate: string | null | undefined, bonus: number): number => {
    const base = scoreMatch(candidate, queryNorm);
    return base > 0 ? base + bonus : 0;
  };

  // 1. Score matching franchises
  const scoredItems: Array<{ score: number; item: EntitySearchItem }> = [];
  for (const f of allFranchiseRows) {
    const best = Math.max(
      scoreWithBonus(f.canonicalCode, 10),
      scoreWithBonus(f.canonicalNameZh, 8),
      scoreWithBonus(f.canonicalNameEn, 5),
      scoreWithBonus(f.id, 8),
      ...f.liquipediaAliases.map((alias) => scoreMatch(alias, queryNorm)),
    );
    if (best <= 0) {
      continue;
    }
    const hit: EntitySearchFranchiseHit = {
      kind: "franchise",
      id: f.id,
      label: f.canonicalNameZh,
      canonicalCode: f.canonicalCode,
      subtitle: f.canonicalNameEn,
      logoUrl: f.logoUrl,
      brandColor: f.brandColor,
      homeCity: homeCityMap.get(f.id) ?? null,
    };
    scoredItems.push({ score: best, item: hit });
  }

  // 2. Query players directly & via player_aliases
  const [directPlayers, aliasMatches] = await Promise.all([
    db
      .select()
      .from(players)
      .where(
        or(
          ilike(players.currentHandle, likePattern),
          ilike(players.realNameZh, likePattern),
          ilike(players.realNamePinyin, likePattern),
          ilike(players.liquipediaSlug, likePattern),
        ),
      )
      .limit(limit * 2),
    db
      .select({
        alias: playerAliases.alias,
        aliasNormalized: playerAliases.aliasNormalized,
        player: players,
      })
      .from(playerAliases)
      .innerJoin(players, eq(playerAliases.playerId, players.id))
      .where(
        or(
          ilike(playerAliases.aliasNormalized, likeNormPattern),
          ilike(playerAliases.alias, likePattern),
        ),
      )
      .limit(limit * 3),
  ]);

  const playerCandidates = new Map<
    string,
    {
      score: number;
      matchedAlias: string | null;
      player: typeof players.$inferSelect;
    }
  >();

  for (const p of directPlayers) {
    const score =
      Math.max(
        scoreWithBonus(p.currentHandle, 12),
        scoreWithBonus(p.realNameZh, 8),
        scoreWithBonus(p.realNamePinyin, 4),
        scoreWithBonus(p.liquipediaSlug, 2),
      ) + (topBidPlayerSet.has(p.id) ? 6 : 0);

    playerCandidates.set(p.id, {
      score,
      matchedAlias: null,
      player: p,
    });
  }

  for (const row of aliasMatches) {
    const p = row.player;
    const aliasScore =
      Math.max(scoreMatch(row.alias, queryNorm), scoreMatch(row.aliasNormalized, queryNorm)) +
      (topBidPlayerSet.has(p.id) ? 6 : 0);
    const showAlias =
      normalizeSearchKey(row.alias) !== normalizeSearchKey(p.currentHandle) ? row.alias : null;
    const existing = playerCandidates.get(p.id);
    if (!existing) {
      playerCandidates.set(p.id, {
        score: aliasScore,
        matchedAlias: showAlias,
        player: p,
      });
    } else if (aliasScore > existing.score) {
      existing.score = aliasScore;
      existing.matchedAlias = showAlias ?? existing.matchedAlias;
    } else if (existing.matchedAlias === null && showAlias !== null) {
      existing.matchedAlias = showAlias;
    }
  }

  for (const candidate of playerCandidates.values()) {
    const p = candidate.player;
    const hit: EntitySearchPlayerHit = {
      kind: "player",
      id: p.id,
      label: p.currentHandle,
      subtitle: p.realNameZh ?? p.realNamePinyin ?? null,
      matchedAlias: candidate.matchedAlias,
      primaryRole: p.primaryRole,
      currentFranchise: p.currentFranchiseId
        ? (franchiseSummaryMap.get(p.currentFranchiseId) ?? null)
        : null,
      avatarUrl: p.avatarUrl ?? null,
      hasTopBid: topBidPlayerSet.has(p.id),
    };
    scoredItems.push({ score: candidate.score, item: hit });
  }

  scoredItems.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.item.label.localeCompare(b.item.label);
  });

  return {
    query,
    items: scoredItems.slice(0, limit).map((entry) => entry.item),
  };
}

/**
 * 5. Undirected teammate co-stint graph derived from season_rosters (role = 'player' only).
 * Retains players with at least 1 co-stint edge so force-directed layouts remain compact & connected.
 */
export async function getTeammateGraphData(): Promise<TeammateGraphResponse> {
  const [franchiseRows, identityRows, playerRows, aliasRows, playerRosterRows, topBidTransferRows] =
    await Promise.all([
      db.select().from(franchises),
      db.select().from(teamIdentities),
      db.select().from(players),
      db.select().from(playerAliases),
      db.select().from(seasonRosters).where(eq(seasonRosters.role, "player")),
      db
        .select({ playerId: transfers.playerId })
        .from(transfers)
        .where(eq(transfers.isTopBid, true)),
    ]);

  const homeCityMap = deriveLatestHomeCityMap(identityRows);
  const sortedFranchises = [...franchiseRows].sort(compareFranchises);
  const franchiseSummaryList: FranchiseSummary[] = sortedFranchises.map((row) =>
    toFranchiseSummary(row, homeCityMap),
  );
  const franchiseById = new Map<string, FranchiseSummary>(
    franchiseSummaryList.map((f) => [f.id, f]),
  );

  const playerById = new Map(playerRows.map((p) => [p.id, p]));

  const aliasesByPlayer = new Map<string, string[]>();
  for (const row of aliasRows) {
    const list = aliasesByPlayer.get(row.playerId) ?? [];
    if (!list.includes(row.alias)) {
      list.push(row.alias);
    }
    aliasesByPlayer.set(row.playerId, list);
  }

  const topBidCountByPlayer = new Map<string, number>();
  for (const row of topBidTransferRows) {
    topBidCountByPlayer.set(row.playerId, (topBidCountByPlayer.get(row.playerId) ?? 0) + 1);
  }

  // Group player rosters by (franchiseId, seasonCode) and track per-player season & franchise history
  const rosterGroups = new Map<
    string,
    { franchiseId: string; seasonCode: string; playerIds: Set<string> }
  >();
  const playerSeasonSet = new Map<string, Set<string>>();
  const playerFranchiseSeasons = new Map<string, Map<string, string[]>>();

  for (const row of playerRosterRows) {
    if (
      !playerById.has(row.playerId) ||
      !franchiseById.has(row.franchiseId) ||
      !isOfficialPelSeasonCode(row.seasonCode)
    ) {
      continue;
    }

    const groupKey = `${row.franchiseId}::${row.seasonCode}`;
    let group = rosterGroups.get(groupKey);
    if (!group) {
      group = {
        franchiseId: row.franchiseId,
        seasonCode: row.seasonCode,
        playerIds: new Set<string>(),
      };
      rosterGroups.set(groupKey, group);
    }
    group.playerIds.add(row.playerId);

    let seasonSet = playerSeasonSet.get(row.playerId);
    if (!seasonSet) {
      seasonSet = new Set<string>();
      playerSeasonSet.set(row.playerId, seasonSet);
    }
    seasonSet.add(row.seasonCode);

    let byFranchise = playerFranchiseSeasons.get(row.playerId);
    if (!byFranchise) {
      byFranchise = new Map<string, string[]>();
      playerFranchiseSeasons.set(row.playerId, byFranchise);
    }
    const fSeasons = byFranchise.get(row.franchiseId) ?? [];
    if (!fSeasons.includes(row.seasonCode)) {
      fSeasons.push(row.seasonCode);
    }
    byFranchise.set(row.franchiseId, fSeasons);
  }

  // Derive undirected co-stint edges merged across seasons & franchises
  const edgeAccumulator = new Map<
    string,
    {
      source: string;
      target: string;
      stints: Map<string, TeammateSharedStint>;
    }
  >();

  for (const group of rosterGroups.values()) {
    const memberIds = [...group.playerIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (memberIds.length < 2) {
      continue;
    }
    const franchise = franchiseById.get(group.franchiseId);
    if (!franchise) {
      continue;
    }

    const stintKey = `${group.franchiseId}::${group.seasonCode}`;
    for (let i = 0; i < memberIds.length; i += 1) {
      const source = memberIds[i];
      if (!source) {
        continue;
      }
      for (let j = i + 1; j < memberIds.length; j += 1) {
        const target = memberIds[j];
        if (!target) {
          continue;
        }
        const edgeId = `${source}__${target}`;
        let acc = edgeAccumulator.get(edgeId);
        if (!acc) {
          acc = {
            source,
            target,
            stints: new Map<string, TeammateSharedStint>(),
          };
          edgeAccumulator.set(edgeId, acc);
        }
        if (!acc.stints.has(stintKey)) {
          acc.stints.set(stintKey, {
            franchiseId: group.franchiseId,
            franchiseCode: franchise.canonicalCode,
            seasonCode: group.seasonCode,
          });
        }
      }
    }
  }

  const teammatesByPlayer = new Map<string, Set<string>>();
  const edges: TeammateGraphEdge[] = [];

  for (const [edgeId, acc] of edgeAccumulator.entries()) {
    const sharedStints = [...acc.stints.values()].sort((a, b) => {
      const seasonCmp = compareSeasonCodes(a.seasonCode, b.seasonCode);
      return seasonCmp !== 0 ? seasonCmp : a.franchiseCode.localeCompare(b.franchiseCode);
    });
    if (sharedStints.length === 0) {
      continue;
    }

    let sourceSet = teammatesByPlayer.get(acc.source);
    if (!sourceSet) {
      sourceSet = new Set<string>();
      teammatesByPlayer.set(acc.source, sourceSet);
    }
    sourceSet.add(acc.target);

    let targetSet = teammatesByPlayer.get(acc.target);
    if (!targetSet) {
      targetSet = new Set<string>();
      teammatesByPlayer.set(acc.target, targetSet);
    }
    targetSet.add(acc.source);

    const distinctSeasonCount = new Set(sharedStints.map((stint) => stint.seasonCode)).size;

    edges.push({
      id: edgeId,
      source: acc.source,
      target: acc.target,
      sharedSeasonsCount: distinctSeasonCount,
      sharedStints,
    });
  }

  edges.sort((a, b) => {
    if (b.sharedSeasonsCount !== a.sharedSeasonsCount) {
      return b.sharedSeasonsCount - a.sharedSeasonsCount;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // Retain only players who have >= 1 co-stint edge
  const nodes: TeammateGraphNode[] = [];
  for (const [playerId, teammateSet] of teammatesByPlayer.entries()) {
    if (teammateSet.size === 0) {
      continue;
    }
    const p = playerById.get(playerId);
    if (!p) {
      continue;
    }

    // Derive primaryFranchiseId: franchise with most player-role seasons (tie-break: latest season -> current -> canonical order)
    let primaryFranchiseId: string | null = p.currentFranchiseId ?? null;
    const byFranchise = playerFranchiseSeasons.get(playerId);
    if (byFranchise && byFranchise.size > 0) {
      let bestFranchiseId: string | null = null;
      let bestCount = -1;
      let bestLatestSeason = "";

      for (const [fId, fSeasons] of byFranchise.entries()) {
        const sortedFSeasons = [...fSeasons].sort(compareSeasonCodes);
        const latest = sortedFSeasons[sortedFSeasons.length - 1] ?? "";
        const count = sortedFSeasons.length;
        if (
          count > bestCount ||
          (count === bestCount && compareSeasonCodes(latest, bestLatestSeason) > 0) ||
          (count === bestCount &&
            latest === bestLatestSeason &&
            fId === p.currentFranchiseId &&
            bestFranchiseId !== p.currentFranchiseId)
        ) {
          bestCount = count;
          bestLatestSeason = latest;
          bestFranchiseId = fId;
        }
      }
      primaryFranchiseId = bestFranchiseId ?? primaryFranchiseId;
    }

    const rawAliases = aliasesByPlayer.get(playerId) ?? [];
    const dedupAliases = rawAliases.filter(
      (a) => a.toLowerCase() !== p.currentHandle.toLowerCase(),
    );

    nodes.push({
      id: p.id,
      handle: p.currentHandle,
      realNameZh: p.realNameZh ?? null,
      avatarUrl: p.avatarUrl ?? null,
      aliases: dedupAliases,
      currentFranchiseId: p.currentFranchiseId ?? null,
      primaryFranchiseId,
      seasonCount: playerSeasonSet.get(playerId)?.size ?? 0,
      teammateCount: teammateSet.size,
      topBidCount: topBidCountByPlayer.get(playerId) ?? 0,
    });
  }

  nodes.sort((a, b) => {
    if (b.teammateCount !== a.teammateCount) {
      return b.teammateCount - a.teammateCount;
    }
    if (b.topBidCount !== a.topBidCount) {
      return b.topBidCount - a.topBidCount;
    }
    return a.handle.localeCompare(b.handle);
  });

  return {
    nodes,
    edges,
    franchises: franchiseSummaryList,
  };
}
