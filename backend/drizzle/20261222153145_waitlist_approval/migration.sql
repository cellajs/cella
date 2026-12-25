ALTER TABLE "submissions" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_approved_by_actors_id_fkey" FOREIGN KEY ("approved_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
-- Before the check on "tokens". A system invitation link holds no membership invitation, and no sign-up reads it anymore.
DELETE FROM "tokens" WHERE "kind" = 'invitation' AND "invitation_id" IS NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_invitation_check" CHECK ("kind" <> 'invitation' OR "invitation_id" IS NOT NULL);