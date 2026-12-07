-- At the top of the generated migration, before `ALTER COLUMN "scopes" SET NOT NULL`: a key issued with `all` stored
-- null. List the app's own `accessScopes.all` in the array, which the template's six entity scopes and `user:read` stand in for here.
UPDATE "api_keys" SET "scopes" = ARRAY['organization:read','organization:write','attachment:read','attachment:write','bundle:read','bundle:write','user:read']::varchar[] WHERE "scopes" IS NULL;--> statement-breakpoint
