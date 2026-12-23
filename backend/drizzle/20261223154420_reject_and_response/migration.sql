ALTER TABLE "sync_state" RENAME COLUMN "answered_at" TO "responded_at";--> statement-breakpoint
-- The old check rejects the new values and the new check rejects the old ones: the check goes, the rows change, the check returns.
ALTER TABLE "lti_contexts" DROP CONSTRAINT "lti_contexts_import_issue_check";--> statement-breakpoint
UPDATE "lti_contexts" SET "import_issue" = replace("import_issue", '_refused', '_rejected') WHERE "import_issue" LIKE '%\_refused';--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_import_issue_check" CHECK ("import_issue" IN ('register_again', 'address_rejected', 'scope_not_granted', 'token_rejected', 'members_rejected', 'retrying', 'failed', 'too_many_members', 'unreadable_members', 'member_limit', 'no_role', 'inactive'));