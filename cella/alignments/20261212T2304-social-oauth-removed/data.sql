-- review:reviewed by:flipvanhaaren (2026-12-16, 60b84760)
-- At the top of the generated migration, above its ALTER TABLE lines.
-- A tenant whose sign-in policy named providers alone would allow every method afterwards: the migration stops there.
-- This lists them:
--   select id, auth_methods from tenants
--     where auth_methods <> '[]'::jsonb and auth_methods - 'github' - 'google' - 'microsoft' = '[]'::jsonb;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tenants" WHERE "auth_methods" <> '[]'::jsonb AND "auth_methods" - 'github' - 'google' - 'microsoft' = '[]'::jsonb) THEN
    RAISE EXCEPTION 'A tenant''s sign-in policy names GitHub, Google or Microsoft alone, and would allow every method without them. Give each such tenant another method first.';
  END IF;
END $$;--> statement-breakpoint
-- What only the provider flow wrote goes. An address a provider's verification link proved stays on its account,
-- where a magic link reaches it.
DELETE FROM "sessions" WHERE "auth_method" IN ('github', 'google', 'microsoft');--> statement-breakpoint
DELETE FROM "tokens" WHERE "kind" IN ('oauth-verification', 'oauth-connect') OR "auth_method" IN ('github', 'google', 'microsoft');--> statement-breakpoint
DELETE FROM "identities" WHERE "kind" = 'oauth';--> statement-breakpoint
UPDATE "tenants" SET "auth_methods" = "auth_methods" - 'github' - 'google' - 'microsoft' WHERE "auth_methods" ?| array['github', 'google', 'microsoft'];--> statement-breakpoint
