import {
  type EntitySearchFranchiseHit,
  type EntitySearchItem,
  type EntitySearchPlayerHit,
  type EntitySearchResult,
  EntitySearchResultSchema,
  type FranchiseSummary,
  type PersonRole,
  type TeammateGraphResponse,
  TeammateGraphResponseSchema,
  type TransferGraphResponse,
  TransferGraphResponseSchema,
} from "@pel/shared";

interface StaticSearchPlayerRecord {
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

interface StaticSearchFranchiseRecord {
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

interface StaticSearchIndex {
  readonly generatedAt: string;
  readonly players: readonly StaticSearchPlayerRecord[];
  readonly franchises: readonly StaticSearchFranchiseRecord[];
}

const PINNED_FEATURED_PLAYER_ID = "p_qzz_754a3056";
const PINNED_FEATURED_FRANCHISE_ID = "tianba";

let cachedSearchIndex: StaticSearchIndex | null = null;
let inflightSearchIndex: Promise<StaticSearchIndex> | null = null;

export function isApiDataSource(): boolean {
  return process.env.NEXT_PUBLIC_DATA_SOURCE === "api";
}

function normalizeSearchKey(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "");
}

function scoreMatch(candidate: string | null | undefined, queryNorm: string): number {
  if (!candidate || queryNorm.length === 0) {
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
    return 72;
  }
  if (candNorm.includes(queryNorm)) {
    return 44;
  }
  return 0;
}

function scoreWithBonus(
  candidate: string | null | undefined,
  queryNorm: string,
  bonus: number,
): number {
  const base = scoreMatch(candidate, queryNorm);
  return base > 0 ? base + bonus : 0;
}

async function loadStaticSearchIndex(signal?: AbortSignal): Promise<StaticSearchIndex> {
  if (cachedSearchIndex) {
    return cachedSearchIndex;
  }
  if (!inflightSearchIndex) {
    inflightSearchIndex = fetch("/data/search-index.json")
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as StaticSearchIndex;
        cachedSearchIndex = json;
        return json;
      })
      .finally(() => {
        inflightSearchIndex = null;
      });
  }
  const index = await inflightSearchIndex;
  if (signal?.aborted) {
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  }
  return index;
}

function toFranchiseSummary(f: StaticSearchFranchiseRecord): FranchiseSummary {
  return {
    id: f.id,
    canonicalCode: f.canonicalCode,
    canonicalNameZh: f.canonicalNameZh,
    canonicalNameEn: f.canonicalNameEn,
    logoUrl: f.logoUrl,
    brandColor: f.brandColor,
    homeCity: f.homeCity,
    isActive: f.isActive,
  };
}

function queryStaticSearchIndex(
  index: StaticSearchIndex,
  rawQuery: string,
  rawLimit: number,
): EntitySearchResult {
  const query = rawQuery.trim();
  const limit = Math.max(1, Math.min(30, rawLimit));

  const franchiseMap = new Map<string, FranchiseSummary>(
    index.franchises.map((f) => [f.id, toFranchiseSummary(f)]),
  );

  // Empty query -> curated recommendations (Qzz #1 + marquee players, Tianba #1 + clubs)
  if (query.length === 0) {
    const playerById = new Map<string, StaticSearchPlayerRecord>(
      index.players.map((p) => [p.id, p]),
    );
    const featuredPlayerIds: string[] = [PINNED_FEATURED_PLAYER_ID];
    const topBidPlayers = index.players
      .filter((p) => p.hasTopBid)
      .sort((a, b) => b.maxTopBidFeeCny - a.maxTopBidFeeCny);

    for (const p of topBidPlayers) {
      if (!featuredPlayerIds.includes(p.id)) {
        featuredPlayerIds.push(p.id);
      }
      if (featuredPlayerIds.length >= Math.min(6, limit)) {
        break;
      }
    }

    const items: EntitySearchItem[] = [];
    for (const pid of featuredPlayerIds) {
      const p = playerById.get(pid);
      if (!p) continue;
      items.push({
        kind: "player",
        id: p.id,
        label: p.handle,
        subtitle: p.realNameZh ?? p.realNamePinyin ?? null,
        matchedAlias: null,
        primaryRole: p.primaryRole,
        currentFranchise: p.currentFranchiseId
          ? (franchiseMap.get(p.currentFranchiseId) ?? null)
          : null,
        avatarUrl: p.avatarUrl,
        hasTopBid: p.hasTopBid,
      });
    }

    const sortedFranchises = [...index.franchises].sort((a, b) => {
      if (a.id === PINNED_FEATURED_FRANCHISE_ID && b.id !== PINNED_FEATURED_FRANCHISE_ID) {
        return -1;
      }
      if (b.id === PINNED_FEATURED_FRANCHISE_ID && a.id !== PINNED_FEATURED_FRANCHISE_ID) {
        return 1;
      }
      return 0;
    });

    for (const f of sortedFranchises) {
      if (items.length >= limit) break;
      items.push({
        kind: "franchise",
        id: f.id,
        label: f.canonicalNameZh,
        canonicalCode: f.canonicalCode,
        subtitle: f.canonicalNameEn,
        logoUrl: f.logoUrl,
        brandColor: f.brandColor,
        homeCity: f.homeCity,
      });
    }

    return { query, items };
  }

  const queryNorm = normalizeSearchKey(query);
  const scoredItems: Array<{ score: number; item: EntitySearchItem }> = [];

  for (const f of index.franchises) {
    const best = Math.max(
      scoreWithBonus(f.canonicalCode, queryNorm, 10),
      scoreWithBonus(f.canonicalNameZh, queryNorm, 8),
      scoreWithBonus(f.canonicalNameEn, queryNorm, 5),
      scoreWithBonus(f.id, queryNorm, 8),
      ...f.aliases.map((alias) => scoreMatch(alias, queryNorm)),
    );
    if (best <= 0) continue;
    const hit: EntitySearchFranchiseHit = {
      kind: "franchise",
      id: f.id,
      label: f.canonicalNameZh,
      canonicalCode: f.canonicalCode,
      subtitle: f.canonicalNameEn,
      logoUrl: f.logoUrl,
      brandColor: f.brandColor,
      homeCity: f.homeCity,
    };
    scoredItems.push({ score: best, item: hit });
  }

  for (const p of index.players) {
    const directScore = Math.max(
      scoreWithBonus(p.handle, queryNorm, 12),
      scoreWithBonus(p.realNameZh, queryNorm, 8),
      scoreWithBonus(p.realNamePinyin, queryNorm, 4),
      scoreWithBonus(p.liquipediaSlug, queryNorm, 2),
    );

    let bestAliasScore = 0;
    let matchedAlias: string | null = null;
    for (const alias of p.aliases) {
      const s = scoreMatch(alias, queryNorm);
      if (s > bestAliasScore) {
        bestAliasScore = s;
        matchedAlias = normalizeSearchKey(alias) !== normalizeSearchKey(p.handle) ? alias : null;
      }
    }

    const bestBase = Math.max(directScore, bestAliasScore);
    if (bestBase <= 0) continue;

    const totalScore = bestBase + (p.hasTopBid ? 6 : 0);
    const hit: EntitySearchPlayerHit = {
      kind: "player",
      id: p.id,
      label: p.handle,
      subtitle: p.realNameZh ?? p.realNamePinyin ?? null,
      matchedAlias: bestAliasScore > directScore ? matchedAlias : null,
      primaryRole: p.primaryRole,
      currentFranchise: p.currentFranchiseId
        ? (franchiseMap.get(p.currentFranchiseId) ?? null)
        : null,
      avatarUrl: p.avatarUrl,
      hasTopBid: p.hasTopBid,
    };
    scoredItems.push({ score: totalScore, item: hit });
  }

  scoredItems.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.label.localeCompare(b.item.label);
  });

  return {
    query,
    items: scoredItems.slice(0, limit).map((entry) => entry.item),
  };
}

export async function fetchTransferGraph(signal?: AbortSignal): Promise<TransferGraphResponse> {
  const endpoint = isApiDataSource() ? "/api/backend/api/graph/transfers" : "/data/transfers.json";
  const res = await fetch(endpoint, { signal });
  if (!res.ok) {
    throw new Error(`数据加载异常 (HTTP ${res.status})`);
  }
  const raw: unknown = await res.json();
  return TransferGraphResponseSchema.parse(raw);
}

export async function fetchTeammateGraph(signal?: AbortSignal): Promise<TeammateGraphResponse> {
  const endpoint = isApiDataSource() ? "/api/backend/api/graph/teammates" : "/data/teammates.json";
  const res = await fetch(endpoint, { signal });
  if (!res.ok) {
    throw new Error(`数据加载异常 (HTTP ${res.status})`);
  }
  const raw: unknown = await res.json();
  return TeammateGraphResponseSchema.parse(raw);
}

export async function searchPelEntitiesClient(
  query: string,
  limit = 12,
  signal?: AbortSignal,
): Promise<EntitySearchResult> {
  if (isApiDataSource()) {
    const params = new URLSearchParams({ q: query.trim(), limit: String(limit) });
    const response = await fetch(`/api/backend/api/entities/search?${params.toString()}`, {
      signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const raw: unknown = await response.json();
    return EntitySearchResultSchema.parse(raw);
  }

  const index = await loadStaticSearchIndex(signal);
  return queryStaticSearchIndex(index, query, limit);
}
