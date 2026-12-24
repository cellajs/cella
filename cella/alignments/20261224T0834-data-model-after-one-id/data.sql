-- review:unreviewed
-- PART 1. At the top of the generated migration, before its first statement.
-- A counter row whose key is no uuid belongs to no channel.
DELETE FROM "channel_counters"
WHERE "channel_key" !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';--> statement-breakpoint
-- A stored counter correction identifies its channel by `channelId`.
UPDATE "sync_incidents" SET "corrections" = (
  SELECT jsonb_agg(CASE WHEN entry ? 'channelKey' THEN (entry - 'channelKey') || jsonb_build_object('channelId', entry->'channelKey') ELSE entry END)
  FROM jsonb_array_elements("corrections") AS entry
) WHERE jsonb_path_exists("corrections", '$[*].channelKey');--> statement-breakpoint

-- PART 2. In place of the generated `USING "<column>"::varchar[]` of each of the six list columns: Postgres has no cast
-- from jsonb to an array. A jsonb list of enum values has no bracket inside a value: with braces for its brackets it is
-- the array's literal. The generated DROP DEFAULT before it and SET DEFAULT after it stay.
ALTER TABLE "lti_installations" ALTER COLUMN "released_fields" SET DATA TYPE varchar[] USING translate("released_fields"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "granted_scopes" SET DATA TYPE varchar[] USING translate("granted_scopes"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "channel_types" SET DATA TYPE varchar[] USING translate("channel_types"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "oauth_clients" ALTER COLUMN "requested_scopes" SET DATA TYPE varchar[] USING translate(NULLIF("requested_scopes", 'null'::jsonb)::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "language_codes" SET DATA TYPE varchar[] USING translate("language_codes"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "auth_methods" SET DATA TYPE varchar[] USING translate("auth_methods"::text, '[]', '{}')::varchar[];--> statement-breakpoint
