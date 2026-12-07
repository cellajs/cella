CREATE TABLE "sync_bulk_markers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"label" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "xid" bigint;--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "discarded_changes" jsonb;