import type {
  DatePrecision,
  DocType,
  FeeSource,
  PersonRole,
  PlayerAliasType,
  PlayerStatus,
  TransferType,
  WindowType,
} from "@pel/shared";
import { type SQL, sql } from "drizzle-orm";
import {
  boolean,
  customType,
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  vector,
} from "drizzle-orm/pg-core";

export const DB_EMBEDDING_DIMENSION = 1024 as const;

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

/**
 * 1. franchises — PEL seat/club entity preventing lineage breaks across renames.
 */
export const franchises = pgTable("franchises", {
  id: text("id").primaryKey(),
  canonicalCode: text("canonical_code").notNull().unique(),
  canonicalNameZh: text("canonical_name_zh").notNull(),
  canonicalNameEn: text("canonical_name_en").notNull(),
  liquipediaPage: text("liquipedia_page").notNull().unique(),
  liquipediaAliases: text("liquipedia_aliases").array().notNull().default(sql`'{}'::text[]`),
  logoUrl: text("logo_url").notNull(),
  brandColor: text("brand_color").notNull(),
  foundedDate: date("founded_date"),
  isActive: boolean("is_active").notNull().default(true),
});

/**
 * 2. team_identities — Seasonal club identity, home city metadata tag, and championship markers.
 */
export const teamIdentities = pgTable(
  "team_identities",
  {
    id: serial("id").primaryKey(),
    franchiseId: text("franchise_id")
      .notNull()
      .references(() => franchises.id, { onDelete: "cascade" }),
    seasonCode: text("season_code").notNull(),
    displayNameZh: text("display_name_zh").notNull(),
    displayNameEn: text("display_name_en").notNull(),
    homeCity: text("home_city"),
    isChampion: boolean("is_champion").notNull().default(false),
    championshipTitle: text("championship_title"),
  },
  (table) => [
    unique("uq_team_identities_franchise_season").on(table.franchiseId, table.seasonCode),
  ],
);

/**
 * 3. players — Player / coach / manager / analyst canonical profile.
 */
export const players = pgTable("players", {
  id: text("id").primaryKey(),
  liquipediaSlug: text("liquipedia_slug").notNull().unique(),
  currentHandle: text("current_handle").notNull(),
  realNameZh: text("real_name_zh"),
  realNamePinyin: text("real_name_pinyin"),
  nationality: text("nationality").notNull().default("cn"),
  primaryRole: text("primary_role").$type<PersonRole>().notNull().default("player"),
  status: text("status").$type<PlayerStatus>().notNull().default("active"),
  currentFranchiseId: text("current_franchise_id").references(() => franchises.id, {
    onDelete: "set null",
  }),
  avatarUrl: text("avatar_url"),
});

/**
 * 4. player_aliases — Disambiguation and multi-alias lookup table.
 */
export const playerAliases = pgTable(
  "player_aliases",
  {
    id: serial("id").primaryKey(),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
    aliasNormalized: text("alias_normalized").notNull(),
    aliasType: text("alias_type").$type<PlayerAliasType>().notNull(),
  },
  (table) => [
    unique("uq_player_aliases_player_norm").on(table.playerId, table.aliasNormalized),
    index("idx_player_aliases_norm").on(table.aliasNormalized),
  ],
);

/**
 * 5. transfers — Directed transfer / role / status transition edges.
 */
export const transfers = pgTable(
  "transfers",
  {
    id: serial("id").primaryKey(),
    sourceKey: text("source_key").notNull().unique(),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    fromFranchiseId: text("from_franchise_id").references(() => franchises.id, {
      onDelete: "set null",
    }),
    toFranchiseId: text("to_franchise_id").references(() => franchises.id, {
      onDelete: "set null",
    }),
    fromExternalTeam: text("from_external_team"),
    toExternalTeam: text("to_external_team"),
    transferDate: date("transfer_date").notNull(),
    rawDateText: text("raw_date_text").notNull(),
    datePrecision: text("date_precision").$type<DatePrecision>().notNull().default("day"),
    seasonCode: text("season_code").notNull(),
    windowType: text("window_type").$type<WindowType>().notNull(),
    transferType: text("transfer_type").$type<TransferType>().notNull(),
    roleFrom: text("role_from"),
    roleTo: text("role_to"),
    feeCny: integer("fee_cny"),
    feeSource: text("fee_source").$type<FeeSource>().notNull().default("undisclosed"),
    feeSourceNote: text("fee_source_note"),
    isTopBid: boolean("is_top_bid").notNull().default(false),
    sourceUrl: text("source_url"),
    sourcePage: text("source_page"),
    notes: text("notes"),
  },
  (table) => [
    index("idx_transfers_player_id").on(table.playerId),
    index("idx_transfers_from_franchise_id").on(table.fromFranchiseId),
    index("idx_transfers_to_franchise_id").on(table.toFranchiseId),
    index("idx_transfers_transfer_date").on(table.transferDate),
    index("idx_transfers_season_code").on(table.seasonCode),
  ],
);

/**
 * 6. season_rosters — Seasonal squad snapshots for teammate graphs and six-degree BFS.
 */
export const seasonRosters = pgTable(
  "season_rosters",
  {
    id: serial("id").primaryKey(),
    franchiseId: text("franchise_id")
      .notNull()
      .references(() => franchises.id, { onDelete: "cascade" }),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    seasonCode: text("season_code").notNull(),
    role: text("role").$type<PersonRole>().notNull().default("player"),
    joinedDate: date("joined_date"),
    leftDate: date("left_date"),
  },
  (table) => [
    unique("uq_season_rosters_franchise_player_season").on(
      table.franchiseId,
      table.playerId,
      table.seasonCode,
    ),
    index("idx_season_rosters_player_id").on(table.playerId),
    index("idx_season_rosters_season_code").on(table.seasonCode),
  ],
);

/**
 * 7. esports_docs — Chinese hybrid RAG corpus (tsvector GIN + vector(1024) HNSW).
 */
export const esportsDocs = pgTable(
  "esports_docs",
  {
    id: serial("id").primaryKey(),
    sourceKey: text("source_key").notNull().unique(),
    title: text("title").notNull(),
    docType: text("doc_type").$type<DocType>().notNull(),
    seasonCode: text("season_code"),
    relatedPlayerIds: text("related_player_ids").array().notNull().default(sql`'{}'::text[]`),
    relatedFranchiseIds: text("related_franchise_ids").array().notNull().default(sql`'{}'::text[]`),
    content: text("content").notNull(),
    segmentedContent: text("segmented_content").notNull(),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL => sql`to_tsvector('simple', segmented_content)`,
    ),
    embedding: vector("embedding", { dimensions: DB_EMBEDDING_DIMENSION }),
    sourceUrl: text("source_url"),
    publishedAt: date("published_at"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_esports_docs_search_vector_gin").using("gin", table.searchVector),
    index("idx_esports_docs_embedding_hnsw").using("hnsw", table.embedding.op("vector_cosine_ops")),
  ],
);

export const schema = {
  franchises,
  teamIdentities,
  players,
  playerAliases,
  transfers,
  seasonRosters,
  esportsDocs,
};

export type Franchise = typeof franchises.$inferSelect;
export type NewFranchise = typeof franchises.$inferInsert;
export type TeamIdentity = typeof teamIdentities.$inferSelect;
export type NewTeamIdentity = typeof teamIdentities.$inferInsert;
export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
export type PlayerAlias = typeof playerAliases.$inferSelect;
export type NewPlayerAlias = typeof playerAliases.$inferInsert;
export type Transfer = typeof transfers.$inferSelect;
export type NewTransfer = typeof transfers.$inferInsert;
export type SeasonRoster = typeof seasonRosters.$inferSelect;
export type NewSeasonRoster = typeof seasonRosters.$inferInsert;
export type EsportsDoc = typeof esportsDocs.$inferSelect;
export type NewEsportsDoc = typeof esportsDocs.$inferInsert;
