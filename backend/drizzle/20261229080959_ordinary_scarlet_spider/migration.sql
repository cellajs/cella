ALTER TABLE "sync_bulk_writes" ADD COLUMN "last_id" uuid;--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "organization_ids" uuid[];