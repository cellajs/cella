-- The old check rejects the new value and the new check rejects the old one: the check goes, the rows change, the check returns.
ALTER TABLE "sync_incidents" DROP CONSTRAINT "sync_incidents_reason_check";--> statement-breakpoint
UPDATE "sync_incidents" SET "reason" = 'wrong_counters' WHERE "reason" = 'wrong_books';--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD CONSTRAINT "sync_incidents_reason_check" CHECK ("reason" IN ('requested', 'lost_slot', 'lost_counters', 'wrong_counters', 'interrupted', 'bulk_write'));--> statement-breakpoint
-- The side effects create "delete_due_tenant"; nothing else drops the function under its old name.
DROP FUNCTION IF EXISTS public."remove_due_tenant"(uuid);
