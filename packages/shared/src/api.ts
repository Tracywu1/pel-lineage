import { z } from "zod";
import {
  DatePrecisionSchema,
  FeeSourceSchema,
  PersonRoleSchema,
  PlayerAliasTypeSchema,
  PlayerStatusSchema,
  TransferTypeSchema,
  WindowTypeSchema,
} from "./schemas.js";
import { OFFICIAL_PEL_SEASON_BY_CODE } from "./seasons.js";

/**
 * Deterministic chronological ordering for PEL season codes
 * (e.g. 2020-S1 < 2021-S1 < ... < 2022-Spring < 2022-Summer < 2024-Fall < 2026-Spring).
 */
const SPLIT_ORDER: Record<string, number> = {
  S1: 1,
  Spring: 2,
  S2: 3,
  Summer: 4,
  S3: 5,
  Fall: 6,
  S4: 7,
  Winter: 8,
};

export function parseSeasonSortKey(seasonCode: string): { year: number; splitOrder: number } {
  const match = seasonCode.match(/^(\d{4})-(.+)$/);
  if (!match?.[1] || !match[2]) {
    return { year: 9999, splitOrder: 99 };
  }
  const year = Number.parseInt(match[1], 10);
  const splitOrder = SPLIT_ORDER[match[2]] ?? 50;
  return { year: Number.isNaN(year) ? 9999 : year, splitOrder };
}

export function compareSeasonCodes(a: string, b: string): number {
  const oa = OFFICIAL_PEL_SEASON_BY_CODE.get(a);
  const ob = OFFICIAL_PEL_SEASON_BY_CODE.get(b);
  if (oa && ob) {
    return oa.order - ob.order;
  }
  const ka = parseSeasonSortKey(a);
  const kb = parseSeasonSortKey(b);
  if (ka.year !== kb.year) {
    return ka.year - kb.year;
  }
  if (ka.splitOrder !== kb.splitOrder) {
    return ka.splitOrder - kb.splitOrder;
  }
  return a.localeCompare(b);
}

export function formatSeasonLabel(seasonCode: string): string {
  const official = OFFICIAL_PEL_SEASON_BY_CODE.get(seasonCode);
  if (official) {
    return official.label;
  }
  const match = seasonCode.match(/^(\d{4})-(.+)$/);
  if (!match?.[1] || !match[2]) {
    return seasonCode;
  }
  const year = match[1];
  const split = match[2];
  if (split === "Spring") {
    return `${year} 春`;
  }
  if (split === "Summer") {
    return `${year} 夏`;
  }
  if (split === "Fall") {
    return `${year} 秋`;
  }
  if (split === "Winter") {
    return `${year} 冬`;
  }
  return `${year} ${split}`;
}

export function formatTransferTypeLabel(transferType: string): string {
  switch (transferType) {
    case "permanent":
      return "正式转会";
    case "loan":
      return "租借 / 外派";
    case "loan_return":
      return "租借归队";
    case "internal_dispatch":
      return "海外分部外派";
    case "internal_return":
      return "海外分部归队";
    case "academy_promotion":
      return "青训 / 二队上调";
    case "debut_join":
      return "签约入队";
    case "external_in":
      return "外部俱乐部转入";
    case "external_out":
      return "转会至外部俱乐部";
    case "free_agent_in":
      return "自由人加盟";
    case "release":
      return "离队 / 解约";
    case "retire":
      return "退役";
    case "status_change":
      return "阵容状态调整";
    case "staff":
      return "赛训 / 管理层变动";
    case "draft":
      return "选秀加盟";
    default:
      return transferType;
  }
}

/**
 * Shared summary DTOs used across Transfer Graph, Player Profile, Team Profile, and Search.
 */
export const FranchiseSummarySchema = z.object({
  id: z.string(),
  canonicalCode: z.string(),
  canonicalNameZh: z.string(),
  canonicalNameEn: z.string(),
  logoUrl: z.string(),
  brandColor: z.string(),
  homeCity: z.string().nullable(),
  isActive: z.boolean(),
});
export type FranchiseSummary = z.infer<typeof FranchiseSummarySchema>;

export const GraphFranchiseSchema = FranchiseSummarySchema.extend({
  liquipediaPage: z.string(),
  foundedDate: z.string().nullable(),
});
export type GraphFranchise = z.infer<typeof GraphFranchiseSchema>;

export const GraphTeamIdentitySchema = z.object({
  id: z.number().int(),
  franchiseId: z.string(),
  seasonCode: z.string(),
  displayNameZh: z.string(),
  displayNameEn: z.string(),
  homeCity: z.string().nullable(),
  isChampion: z.boolean(),
  championshipTitle: z.string().nullable(),
});
export type GraphTeamIdentity = z.infer<typeof GraphTeamIdentitySchema>;

export const GraphSeasonSchema = z.object({
  code: z.string(),
  label: z.string(),
  year: z.number().int(),
  order: z.number().int(),
});
export type GraphSeason = z.infer<typeof GraphSeasonSchema>;

export const GraphPlayerSchema = z.object({
  id: z.string(),
  liquipediaSlug: z.string(),
  currentHandle: z.string(),
  realNameZh: z.string().nullable(),
  realNamePinyin: z.string().nullable(),
  nationality: z.string(),
  primaryRole: PersonRoleSchema,
  status: PlayerStatusSchema,
  currentFranchiseId: z.string().nullable(),
  avatarUrl: z.string().nullable().default(null),
});
export type GraphPlayer = z.infer<typeof GraphPlayerSchema>;

export const GraphTransferSchema = z.object({
  id: z.number().int(),
  playerId: z.string(),
  fromFranchiseId: z.string().nullable(),
  toFranchiseId: z.string().nullable(),
  fromExternalTeam: z.string().nullable().default(null),
  toExternalTeam: z.string().nullable().default(null),
  transferDate: z.string(),
  rawDateText: z.string(),
  datePrecision: DatePrecisionSchema,
  seasonCode: z.string(),
  windowType: WindowTypeSchema,
  transferType: TransferTypeSchema,
  roleFrom: z.string().nullable(),
  roleTo: z.string().nullable(),
  feeCny: z.number().int().nullable(),
  feeSource: FeeSourceSchema.default("undisclosed"),
  feeSourceNote: z.string().nullable().default(null),
  isTopBid: z.boolean(),
  sourceUrl: z.string().nullable(),
  notes: z.string().nullable(),
});
export type GraphTransfer = z.infer<typeof GraphTransferSchema>;

/**
 * 1. GET /api/graph/transfers
 */
export const TransferGraphResponseSchema = z.object({
  franchises: z.array(GraphFranchiseSchema),
  teamIdentities: z.array(GraphTeamIdentitySchema),
  seasons: z.array(GraphSeasonSchema),
  players: z.array(GraphPlayerSchema),
  transfers: z.array(GraphTransferSchema),
});
export type TransferGraphResponse = z.infer<typeof TransferGraphResponseSchema>;

/**
 * 2. GET /api/players/:id
 */
export const PlayerAliasItemSchema = z.object({
  id: z.number().int(),
  alias: z.string(),
  aliasNormalized: z.string(),
  aliasType: PlayerAliasTypeSchema,
});
export type PlayerAliasItem = z.infer<typeof PlayerAliasItemSchema>;

export const PlayerTransferItemSchema = GraphTransferSchema.extend({
  fromFranchise: FranchiseSummarySchema.nullable(),
  toFranchise: FranchiseSummarySchema.nullable(),
});
export type PlayerTransferItem = z.infer<typeof PlayerTransferItemSchema>;

export const TeammateSummarySchema = z.object({
  id: z.string(),
  currentHandle: z.string(),
  realNameZh: z.string().nullable(),
  role: PersonRoleSchema,
  avatarUrl: z.string().nullable().default(null),
});
export type TeammateSummary = z.infer<typeof TeammateSummarySchema>;

export const SeasonTeammatesGroupSchema = z.object({
  seasonCode: z.string(),
  seasonLabel: z.string(),
  franchise: FranchiseSummarySchema,
  teammates: z.array(TeammateSummarySchema),
});
export type SeasonTeammatesGroup = z.infer<typeof SeasonTeammatesGroupSchema>;

export const PlayerProfileResponseSchema = z.object({
  player: GraphPlayerSchema.extend({
    currentFranchise: FranchiseSummarySchema.nullable(),
  }),
  aliases: z.array(PlayerAliasItemSchema),
  transfers: z.array(PlayerTransferItemSchema),
  teammatesBySeason: z.array(SeasonTeammatesGroupSchema),
});
export type PlayerProfileResponse = z.infer<typeof PlayerProfileResponseSchema>;

/**
 * 3. GET /api/teams/:id
 */
export const TeamRosterMemberSchema = z.object({
  id: z.string(),
  currentHandle: z.string(),
  realNameZh: z.string().nullable(),
  realNamePinyin: z.string().nullable(),
  primaryRole: PersonRoleSchema,
  status: PlayerStatusSchema,
  avatarUrl: z.string().nullable().default(null),
});
export type TeamRosterMember = z.infer<typeof TeamRosterMemberSchema>;

export const TeamTransferItemSchema = GraphTransferSchema.extend({
  direction: z.enum(["in", "out", "internal"]),
  player: z.object({
    id: z.string(),
    currentHandle: z.string(),
    realNameZh: z.string().nullable(),
    primaryRole: PersonRoleSchema,
    avatarUrl: z.string().nullable().default(null),
  }),
  fromFranchise: FranchiseSummarySchema.nullable(),
  toFranchise: FranchiseSummarySchema.nullable(),
});
export type TeamTransferItem = z.infer<typeof TeamTransferItemSchema>;

export const TeamChampionshipItemSchema = z.object({
  seasonCode: z.string(),
  seasonLabel: z.string(),
  title: z.string(),
  homeCity: z.string().nullable(),
});
export type TeamChampionshipItem = z.infer<typeof TeamChampionshipItemSchema>;

export const TeamProfileResponseSchema = z.object({
  franchise: GraphFranchiseSchema.extend({
    liquipediaAliases: z.array(z.string()),
  }),
  identities: z.array(GraphTeamIdentitySchema),
  championships: z.array(TeamChampionshipItemSchema),
  currentRoster: z.array(TeamRosterMemberSchema),
  transfers: z.array(TeamTransferItemSchema),
});
export type TeamProfileResponse = z.infer<typeof TeamProfileResponseSchema>;

/**
 * 4. GET /api/entities/search?q=...
 */
export const EntitySearchPlayerHitSchema = z.object({
  kind: z.literal("player"),
  id: z.string(),
  label: z.string(),
  subtitle: z.string().nullable(),
  matchedAlias: z.string().nullable(),
  primaryRole: PersonRoleSchema,
  currentFranchise: FranchiseSummarySchema.nullable(),
  avatarUrl: z.string().nullable().default(null),
  hasTopBid: z.boolean(),
});
export type EntitySearchPlayerHit = z.infer<typeof EntitySearchPlayerHitSchema>;

export const EntitySearchFranchiseHitSchema = z.object({
  kind: z.literal("franchise"),
  id: z.string(),
  label: z.string(),
  canonicalCode: z.string(),
  subtitle: z.string().nullable(),
  logoUrl: z.string(),
  brandColor: z.string(),
  homeCity: z.string().nullable(),
});
export type EntitySearchFranchiseHit = z.infer<typeof EntitySearchFranchiseHitSchema>;

export const EntitySearchItemSchema = z.discriminatedUnion("kind", [
  EntitySearchPlayerHitSchema,
  EntitySearchFranchiseHitSchema,
]);
export type EntitySearchItem = z.infer<typeof EntitySearchItemSchema>;

export const EntitySearchResultSchema = z.object({
  query: z.string(),
  items: z.array(EntitySearchItemSchema),
});
export type EntitySearchResult = z.infer<typeof EntitySearchResultSchema>;

/**
 * 5. GET /api/graph/teammates & GET /api/graph/teammates/path
 */
export const TeammateSharedStintSchema = z.object({
  franchiseId: z.string(),
  franchiseCode: z.string(),
  seasonCode: z.string(),
});
export type TeammateSharedStint = z.infer<typeof TeammateSharedStintSchema>;

export const TeammateGraphNodeSchema = z.object({
  id: z.string(),
  handle: z.string(),
  realNameZh: z.string().nullable(),
  avatarUrl: z.string().nullable().default(null),
  aliases: z.array(z.string()),
  currentFranchiseId: z.string().nullable(),
  primaryFranchiseId: z.string().nullable(),
  seasonCount: z.number().int().nonnegative(),
  teammateCount: z.number().int().nonnegative(),
  topBidCount: z.number().int().nonnegative(),
});
export type TeammateGraphNode = z.infer<typeof TeammateGraphNodeSchema>;

export const TeammateGraphEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  sharedSeasonsCount: z.number().int().positive(),
  sharedStints: z.array(TeammateSharedStintSchema),
});
export type TeammateGraphEdge = z.infer<typeof TeammateGraphEdgeSchema>;

export const TeammateGraphResponseSchema = z.object({
  nodes: z.array(TeammateGraphNodeSchema),
  edges: z.array(TeammateGraphEdgeSchema),
  franchises: z.array(FranchiseSummarySchema),
});
export type TeammateGraphResponse = z.infer<typeof TeammateGraphResponseSchema>;

export const TeammateShortestPathResponseSchema = z.object({
  sourcePlayerId: z.string(),
  targetPlayerId: z.string(),
  found: z.boolean(),
  degrees: z.number().int(),
  totalSharedSeasons: z.number().int().nonnegative(),
  nodeIds: z.array(z.string()),
  nodes: z.array(TeammateGraphNodeSchema),
  edges: z.array(TeammateGraphEdgeSchema),
});
export type TeammateShortestPathResponse = z.infer<typeof TeammateShortestPathResponseSchema>;

/**
 * CanvasActionSchema — shared protocol for Canvas2D focus/filter actions
 * (used by Cmd+K entity jump in Ticket #03 and AI historian actions in Ticket #05).
 */
export const CanvasActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("focus_player"),
    playerId: z.string().min(1),
  }),
  z.object({
    type: z.literal("focus_franchise"),
    franchiseId: z.string().min(1),
  }),
  z.object({
    type: z.literal("select_transfer"),
    transferId: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("set_filter"),
    filterOnlyTopBid: z.boolean().optional(),
    showStaffTransfers: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("reset_view"),
  }),
]);
export type CanvasAction = z.infer<typeof CanvasActionSchema>;
