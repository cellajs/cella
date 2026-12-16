-- review:unreviewed
-- After the table's rename. The side effects create both triggers again under the new table name.
ALTER TABLE "sync_bulk_writes" RENAME CONSTRAINT "sync_bulk_markers_pkey" TO "sync_bulk_writes_pkey";--> statement-breakpoint
DROP TRIGGER "sync_bulk_markers_admin_only_write_trigger" ON "sync_bulk_writes";--> statement-breakpoint
DROP TRIGGER "sync_bulk_markers_admin_only_truncate_trigger" ON "sync_bulk_writes";
