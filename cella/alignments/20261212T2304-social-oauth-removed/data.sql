-- review status:unreviewed
-- Before the migration, against each environment: a tenant this lists allowed providers alone, and allows every
-- sign-in method once its policy is empty.
--   select id, auth_methods from tenants
--     where auth_methods <> '[]'::jsonb and auth_methods - 'github' - 'google' - 'microsoft' = '[]'::jsonb;
-- At the top of the generated migration, above its ALTER TABLE lines: what only the provider flow wrote goes. An
-- address a provider's verification link proved stays on its account, where a magic link reaches it.
DELETE FROM "sessions" WHERE "auth_method" IN ('github', 'google', 'microsoft');--> statement-breakpoint
DELETE FROM "tokens" WHERE "kind" IN ('oauth-verification', 'oauth-connect') OR "auth_method" IN ('github', 'google', 'microsoft');--> statement-breakpoint
DELETE FROM "identities" WHERE "kind" = 'oauth';--> statement-breakpoint
UPDATE "tenants" SET "auth_methods" = "auth_methods" - 'github' - 'google' - 'microsoft' WHERE "auth_methods" ?| array['github', 'google', 'microsoft'];--> statement-breakpoint
