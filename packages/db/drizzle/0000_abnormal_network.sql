CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "esports_docs" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_key" text NOT NULL,
	"title" text NOT NULL,
	"doc_type" text NOT NULL,
	"season_code" text,
	"related_player_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"related_franchise_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"content" text NOT NULL,
	"segmented_content" text NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', segmented_content)) STORED,
	"embedding" vector(1024),
	"source_url" text,
	"published_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "esports_docs_source_key_unique" UNIQUE("source_key")
);
--> statement-breakpoint
CREATE TABLE "franchises" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_code" text NOT NULL,
	"canonical_name_zh" text NOT NULL,
	"canonical_name_en" text NOT NULL,
	"liquipedia_page" text NOT NULL,
	"liquipedia_aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"logo_url" text NOT NULL,
	"brand_color" text NOT NULL,
	"founded_date" date,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "franchises_canonical_code_unique" UNIQUE("canonical_code"),
	CONSTRAINT "franchises_liquipedia_page_unique" UNIQUE("liquipedia_page")
);
--> statement-breakpoint
CREATE TABLE "player_aliases" (
	"id" serial PRIMARY KEY NOT NULL,
	"player_id" text NOT NULL,
	"alias" text NOT NULL,
	"alias_normalized" text NOT NULL,
	"alias_type" text NOT NULL,
	CONSTRAINT "uq_player_aliases_player_norm" UNIQUE("player_id","alias_normalized")
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" text PRIMARY KEY NOT NULL,
	"liquipedia_slug" text NOT NULL,
	"current_handle" text NOT NULL,
	"real_name_zh" text,
	"real_name_pinyin" text,
	"nationality" text DEFAULT 'cn' NOT NULL,
	"primary_role" text DEFAULT 'player' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"current_franchise_id" text,
	CONSTRAINT "players_liquipedia_slug_unique" UNIQUE("liquipedia_slug")
);
--> statement-breakpoint
CREATE TABLE "season_rosters" (
	"id" serial PRIMARY KEY NOT NULL,
	"franchise_id" text NOT NULL,
	"player_id" text NOT NULL,
	"season_code" text NOT NULL,
	"role" text DEFAULT 'player' NOT NULL,
	"joined_date" date,
	"left_date" date,
	CONSTRAINT "uq_season_rosters_franchise_player_season" UNIQUE("franchise_id","player_id","season_code")
);
--> statement-breakpoint
CREATE TABLE "team_identities" (
	"id" serial PRIMARY KEY NOT NULL,
	"franchise_id" text NOT NULL,
	"season_code" text NOT NULL,
	"display_name_zh" text NOT NULL,
	"display_name_en" text NOT NULL,
	"home_city" text,
	"is_champion" boolean DEFAULT false NOT NULL,
	"championship_title" text,
	CONSTRAINT "uq_team_identities_franchise_season" UNIQUE("franchise_id","season_code")
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_key" text NOT NULL,
	"player_id" text NOT NULL,
	"from_franchise_id" text,
	"to_franchise_id" text,
	"transfer_date" date NOT NULL,
	"raw_date_text" text NOT NULL,
	"date_precision" text DEFAULT 'day' NOT NULL,
	"season_code" text NOT NULL,
	"window_type" text NOT NULL,
	"transfer_type" text NOT NULL,
	"role_from" text,
	"role_to" text,
	"fee_cny" integer,
	"is_top_bid" boolean DEFAULT false NOT NULL,
	"source_url" text,
	"source_page" text,
	"notes" text,
	CONSTRAINT "transfers_source_key_unique" UNIQUE("source_key")
);
--> statement-breakpoint
ALTER TABLE "player_aliases" ADD CONSTRAINT "player_aliases_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_current_franchise_id_franchises_id_fk" FOREIGN KEY ("current_franchise_id") REFERENCES "public"."franchises"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_rosters" ADD CONSTRAINT "season_rosters_franchise_id_franchises_id_fk" FOREIGN KEY ("franchise_id") REFERENCES "public"."franchises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_rosters" ADD CONSTRAINT "season_rosters_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_identities" ADD CONSTRAINT "team_identities_franchise_id_franchises_id_fk" FOREIGN KEY ("franchise_id") REFERENCES "public"."franchises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_from_franchise_id_franchises_id_fk" FOREIGN KEY ("from_franchise_id") REFERENCES "public"."franchises"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_to_franchise_id_franchises_id_fk" FOREIGN KEY ("to_franchise_id") REFERENCES "public"."franchises"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_esports_docs_search_vector_gin" ON "esports_docs" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "idx_esports_docs_embedding_hnsw" ON "esports_docs" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "idx_player_aliases_norm" ON "player_aliases" USING btree ("alias_normalized");--> statement-breakpoint
CREATE INDEX "idx_season_rosters_player_id" ON "season_rosters" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "idx_season_rosters_season_code" ON "season_rosters" USING btree ("season_code");--> statement-breakpoint
CREATE INDEX "idx_transfers_player_id" ON "transfers" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "idx_transfers_from_franchise_id" ON "transfers" USING btree ("from_franchise_id");--> statement-breakpoint
CREATE INDEX "idx_transfers_to_franchise_id" ON "transfers" USING btree ("to_franchise_id");--> statement-breakpoint
CREATE INDEX "idx_transfers_transfer_date" ON "transfers" USING btree ("transfer_date");--> statement-breakpoint
CREATE INDEX "idx_transfers_season_code" ON "transfers" USING btree ("season_code");