ALTER TABLE "requests" RENAME TO "submissions";--> statement-breakpoint
ALTER TABLE "activities" RENAME COLUMN "context" TO "source_details";--> statement-breakpoint
ALTER TABLE "lti_contexts" RENAME COLUMN "import_read_count" TO "import_found_count";--> statement-breakpoint
ALTER TABLE "notifications" RENAME COLUMN "context_id" TO "thread_id";--> statement-breakpoint
ALTER TABLE "yjs_documents" RENAME COLUMN "generation" TO "seed_id";--> statement-breakpoint
ALTER INDEX "requests_emails" RENAME TO "submissions_emails";--> statement-breakpoint
ALTER INDEX "requests_created_at" RENAME TO "submissions_created_at";--> statement-breakpoint
ALTER INDEX "requests_unique_signup_email_kind" RENAME TO "submissions_unique_signup_email_kind";--> statement-breakpoint
-- After the rename of the table "requests" to "submissions".
ALTER TABLE "submissions" RENAME CONSTRAINT "requests_pkey" TO "submissions_pkey";--> statement-breakpoint
-- Anywhere after that. An invitation that waits for its channel's publish is a draft.
UPDATE "invitations" SET "status" = 'draft' WHERE "status" = 'held';--> statement-breakpoint
-- A stored contact, info or waitlist row is a submission. Activities are append-only, so the trigger steps aside.
ALTER TABLE "activities" DISABLE TRIGGER "activities_immutable_keys_trigger";--> statement-breakpoint
UPDATE "activities" SET "resource_type" = 'submission' WHERE "resource_type" = 'request';--> statement-breakpoint
UPDATE "activities" SET "type" = 'submission.' || split_part("type", '.', 2) WHERE "type" LIKE 'request.%';--> statement-breakpoint
ALTER TABLE "activities" ENABLE TRIGGER "activities_immutable_keys_trigger";--> statement-breakpoint
-- Anywhere. A pending add-identity token cannot finish under its old kind: its cookie took the new name too.
DELETE FROM "tokens" WHERE "kind" = 'sso-connect';--> statement-breakpoint
UPDATE "tokens" SET "redirect_path" = replace("redirect_path", '?connect=', '?addIdentity=') WHERE "kind" = 'magic' AND "redirect_path" LIKE '%?connect=%';
