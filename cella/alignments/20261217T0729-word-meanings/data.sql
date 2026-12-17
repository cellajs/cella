-- review:unreviewed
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
