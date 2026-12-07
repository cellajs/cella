-- Hand-written: a key issued with `all` stored null and now holds the scope list as it stands, the template's `accessScopes.all`.
UPDATE "api_keys" SET "scopes" = ARRAY['organization:read','organization:write','attachment:read','attachment:write','bundle:read','bundle:write','user:read']::varchar[] WHERE "scopes" IS NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "scopes" SET NOT NULL;
