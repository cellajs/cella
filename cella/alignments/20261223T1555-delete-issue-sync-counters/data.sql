-- review:unreviewed
-- In place of the generated `DROP CONSTRAINT "sync_incidents_reason_check", ADD CONSTRAINT ...` statement: these two lines,
-- then the generated statement with its `DROP CONSTRAINT "sync_incidents_reason_check", ` part removed.
-- The old check rejects the new value and the new check rejects the old one: the check goes, the rows change, the check returns.
ALTER TABLE "sync_incidents" DROP CONSTRAINT "sync_incidents_reason_check";--> statement-breakpoint
UPDATE "sync_incidents" SET "reason" = 'wrong_counters' WHERE "reason" = 'wrong_books';--> statement-breakpoint
-- At the end of the migration. The side effects create "delete_due_tenant"; nothing else drops the function under its old name.
DROP FUNCTION IF EXISTS public."remove_due_tenant"(uuid);
