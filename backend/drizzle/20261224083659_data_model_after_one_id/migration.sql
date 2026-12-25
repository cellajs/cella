-- The data model after one id: indexes no query reads go, a counter row is keyed by its channel's uuid, and a list of
-- enum values is a varchar[]. Hand-written: the two statements below and each `USING translate(...)`.
-- A counter row whose key is no uuid belongs to no channel.
DELETE FROM "channel_counters"
WHERE "channel_key" !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';--> statement-breakpoint
-- A stored counter correction identifies its channel by `channelId`.
UPDATE "sync_incidents" SET "corrections" = (
  SELECT jsonb_agg(CASE WHEN entry ? 'channelKey' THEN (entry - 'channelKey') || jsonb_build_object('channelId', entry->'channelKey') ELSE entry END)
  FROM jsonb_array_elements("corrections") AS entry
) WHERE jsonb_path_exists("corrections", '$[*].channelKey');--> statement-breakpoint
ALTER TABLE "channel_counters" RENAME COLUMN "channel_key" TO "channel_id";--> statement-breakpoint
DROP INDEX "invitations_org_status_idx";--> statement-breakpoint
DROP INDEX "memberships_created_by_idx";--> statement-breakpoint
DROP INDEX "memberships_updated_by_idx";--> statement-breakpoint
DROP INDEX "memberships_channel_org_role_idx";--> statement-breakpoint
DROP INDEX "memberships_org_user_idx";--> statement-breakpoint
DROP INDEX "attachments_updated_by_index";--> statement-breakpoint
DROP INDEX "devices_user_id_emailed_at_idx";--> statement-breakpoint
DROP INDEX "sessions_user_id_idx";--> statement-breakpoint
DROP INDEX "sessions_user_id_ip_hash_idx";--> statement-breakpoint
DROP INDEX "sessions_ip_subnet_hash_idx";--> statement-breakpoint
DROP INDEX "passkey_challenges_expires_at_idx";--> statement-breakpoint
DROP INDEX "bundles_updated_by_index";--> statement-breakpoint
DROP INDEX "organizations_created_by_index";--> statement-breakpoint
DROP INDEX "organizations_updated_by_index";--> statement-breakpoint
DROP INDEX "tenants_kind_index";--> statement-breakpoint
DROP INDEX "tenants_status_index";--> statement-breakpoint
DROP INDEX "users_email_index";--> statement-breakpoint
DROP INDEX "service_accounts_organization_id_idx";--> statement-breakpoint
ALTER TABLE "channel_counters" ALTER COLUMN "channel_id" SET DATA TYPE uuid USING "channel_id"::uuid;--> statement-breakpoint
-- A jsonb list of enum values has no bracket inside a value: with braces for its brackets it is the array's literal.
ALTER TABLE "lti_installations" ALTER COLUMN "released_fields" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "released_fields" SET DATA TYPE varchar[] USING translate("released_fields"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "released_fields" SET DEFAULT '{}'::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "granted_scopes" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "granted_scopes" SET DATA TYPE varchar[] USING translate("granted_scopes"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "granted_scopes" SET DEFAULT '{}'::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "channel_types" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "channel_types" SET DATA TYPE varchar[] USING translate("channel_types"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "lti_installations" ALTER COLUMN "channel_types" SET DEFAULT '{}'::varchar[];--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "channel_type" SET DATA TYPE varchar USING "channel_type"::varchar;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "activity_id" SET DATA TYPE varchar(50) USING "activity_id"::varchar(50);--> statement-breakpoint
ALTER TABLE "oauth_clients" ALTER COLUMN "requested_scopes" SET DATA TYPE varchar[] USING translate(NULLIF("requested_scopes", 'null'::jsonb)::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "language_codes" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "language_codes" SET DATA TYPE varchar[] USING translate("language_codes"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "language_codes" SET DEFAULT '{en}'::varchar[];--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "auth_methods" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "auth_methods" SET DATA TYPE varchar[] USING translate("auth_methods"::text, '[]', '{}')::varchar[];--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "auth_methods" SET DEFAULT '{}'::varchar[];--> statement-breakpoint
DROP INDEX "activities_created_at_index";--> statement-breakpoint
CREATE INDEX "activities_created_at_index" ON "activities" ("created_at");--> statement-breakpoint
DROP INDEX "notifications_user_unread_index";--> statement-breakpoint
CREATE INDEX "notifications_user_unread_index" ON "notifications" ("user_id") WHERE "read_at" is null;--> statement-breakpoint
DROP INDEX "notifications_user_created_index";--> statement-breakpoint
CREATE INDEX "notifications_user_created_index" ON "notifications" ("user_id","created_at","id");--> statement-breakpoint
DROP INDEX "submissions_emails";--> statement-breakpoint
CREATE INDEX "submissions_emails" ON "submissions" ("email");--> statement-breakpoint
DROP INDEX "submissions_created_at";--> statement-breakpoint
CREATE INDEX "submissions_created_at" ON "submissions" ("created_at");--> statement-breakpoint
DROP INDEX "tenants_expires_at_index";--> statement-breakpoint
CREATE INDEX "tenants_expires_at_index" ON "tenants" ("expires_at") WHERE "expires_at" is not null;--> statement-breakpoint
DROP INDEX "tenants_created_at_index";--> statement-breakpoint
CREATE INDEX "tenants_created_at_index" ON "tenants" ("created_at");--> statement-breakpoint
DROP INDEX "users_name_index";--> statement-breakpoint
CREATE INDEX "users_name_index" ON "users" ("name");--> statement-breakpoint
DROP INDEX "users_created_at_index";--> statement-breakpoint
CREATE INDEX "users_created_at_index" ON "users" ("created_at");--> statement-breakpoint
CREATE INDEX "invitations_channel_id_email_idx" ON "invitations" ("channel_id","email");--> statement-breakpoint
CREATE INDEX "memberships_channel_id_role_idx" ON "memberships" ("channel_id","role");--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_released_fields_check" CHECK ("released_fields" <@ ARRAY['name', 'email', 'picture']::varchar[]);--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_channel_types_check" CHECK ("channel_types" <@ ARRAY['organization']::varchar[]);--> statement-breakpoint
ALTER TABLE "lti_installations" ADD CONSTRAINT "lti_installations_granted_scopes_check" CHECK ("granted_scopes" <@ ARRAY['organization:read', 'organization:write', 'attachment:read', 'attachment:write', 'bundle:read', 'bundle:write', 'member:read']::varchar[]);--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_requested_scopes_check" CHECK ("requested_scopes" <@ ARRAY['organization:read', 'organization:write', 'attachment:read', 'attachment:write', 'bundle:read', 'bundle:write', 'member:read']::varchar[]);--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_language_codes_check" CHECK ("language_codes" <@ ARRAY['en']::varchar[]);--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_scopes_check" CHECK ("scopes" <@ ARRAY['organization:read', 'organization:write', 'attachment:read', 'attachment:write', 'bundle:read', 'bundle:write', 'member:read']::varchar[]);