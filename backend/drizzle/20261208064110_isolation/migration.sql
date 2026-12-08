CREATE TABLE "sync_bulk_markers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"label" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Hand-written: each channel table's <table>_code_trigger reads the column dropped below: CASCADE drops them with their function.
DROP FUNCTION IF EXISTS assign_channel_code() CASCADE;--> statement-breakpoint
DROP FUNCTION IF EXISTS next_channel_code(varchar, varchar, uuid);--> statement-breakpoint
DROP TABLE "channel_codes";--> statement-breakpoint
DROP TABLE "product_number_moves";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_slug_key";--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "share_code" varchar(12);--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "shared_by" uuid;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "share_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "xid" bigint;--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD COLUMN "discarded_changes" jsonb;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "brought_along" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Hand-written: an organization membership at a role some channel's `organizationRoles` names, other than the organization's most privileged, ended with its holder's last membership below, and keeps that end as brought along. The template's channels name no role.
UPDATE "memberships" SET "brought_along" = true WHERE "channel_type" = 'organization' AND "role" = ANY(ARRAY[]::varchar[]);--> statement-breakpoint
ALTER TABLE "attachments" DROP COLUMN "public";--> statement-breakpoint
ALTER TABLE "signing_keys" DROP COLUMN "public_jwk";--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN "public";--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN "code";--> statement-breakpoint
ALTER TABLE "bundles" DROP COLUMN "public";--> statement-breakpoint
ALTER TABLE "invitations" ALTER COLUMN "role" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "memberships" ALTER COLUMN "role" DROP DEFAULT;--> statement-breakpoint
-- Hand-written: a key issued with `all` stored null and now holds the scope list as it stands, the template's `accessScopes.all`.
UPDATE "api_keys" SET "scopes" = ARRAY['organization:read','organization:write','attachment:read','attachment:write','bundle:read','bundle:write','user:read']::varchar[] WHERE "scopes" IS NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "scopes" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_tenant_id_slug_key" UNIQUE("tenant_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "attachments_share_code_index" ON "attachments" ("share_code") WHERE "share_code" is not null;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_shared_by_actors_id_fkey" FOREIGN KEY ("shared_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_shared_check" CHECK ("shared" = ("share_code" is not null));--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id"));--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id"));--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id"));--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_channel_id_check" CHECK (("channel_type" = 'organization' AND "channel_id" IS NOT DISTINCT FROM "organization_id"));