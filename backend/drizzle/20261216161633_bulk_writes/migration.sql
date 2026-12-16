ALTER TABLE "sync_bulk_markers" RENAME TO "sync_bulk_writes";--> statement-breakpoint
ALTER TABLE "sync_bulk_writes" RENAME CONSTRAINT "sync_bulk_markers_pkey" TO "sync_bulk_writes_pkey";--> statement-breakpoint
-- The side effects create both triggers again under the new table name.
DROP TRIGGER "sync_bulk_markers_admin_only_write_trigger" ON "sync_bulk_writes";--> statement-breakpoint
DROP TRIGGER "sync_bulk_markers_admin_only_truncate_trigger" ON "sync_bulk_writes";
