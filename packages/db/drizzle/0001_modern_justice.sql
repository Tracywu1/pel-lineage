ALTER TABLE "players" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "fee_source" text DEFAULT 'undisclosed' NOT NULL;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "fee_source_note" text;