-- GitHub, Google and Microsoft sign-in is gone: what only that flow wrote goes with it. An address a provider's
-- verification link proved stays on its account, where a magic link reaches it.
-- A tenant whose sign-in policy named providers alone would allow every method afterwards: the migration stops there.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tenants" WHERE "auth_methods" <> '[]'::jsonb AND "auth_methods" - 'github' - 'google' - 'microsoft' = '[]'::jsonb) THEN
    RAISE EXCEPTION 'A tenant''s sign-in policy names GitHub, Google or Microsoft alone, and would allow every method without them. Give each such tenant another method first.';
  END IF;
END $$;--> statement-breakpoint
DELETE FROM "sessions" WHERE "auth_method" IN ('github', 'google', 'microsoft');--> statement-breakpoint
DELETE FROM "tokens" WHERE "kind" IN ('oauth-verification', 'oauth-connect') OR "auth_method" IN ('github', 'google', 'microsoft');--> statement-breakpoint
DELETE FROM "identities" WHERE "kind" = 'oauth';--> statement-breakpoint
UPDATE "tenants" SET "auth_methods" = "auth_methods" - 'github' - 'google' - 'microsoft' WHERE "auth_methods" ?| array['github', 'google', 'microsoft'];--> statement-breakpoint
ALTER TABLE "tokens" DROP CONSTRAINT "tokens_identity_id_identities_id_fkey";--> statement-breakpoint
ALTER TABLE "tokens" DROP COLUMN "identity_id";--> statement-breakpoint
ALTER TABLE "tokens" DROP COLUMN "pending_sign_up";--> statement-breakpoint
ALTER TABLE "identities" ALTER COLUMN "kind" DROP DEFAULT;