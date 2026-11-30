ALTER TABLE "activities" ADD COLUMN "category" varchar DEFAULT 'content' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "outcome" varchar DEFAULT 'success' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "source" varchar DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "proof_type" varchar;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "proof_id" varchar(50);--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "trace_id" varchar(32);--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "context" jsonb;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "changes" jsonb;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "unrecorded_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "unrecorded_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "action" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "table_name" DROP NOT NULL;