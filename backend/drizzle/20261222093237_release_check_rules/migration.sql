-- Hand-written: notifications of a removed tenant go before the table gets its key to the organization.
DELETE FROM "notifications" n WHERE NOT EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = n."organization_id" AND o."tenant_id" = n."tenant_id");--> statement-breakpoint
-- Hand-written: a function of the folders before this one that no side effect creates any more.
DROP FUNCTION IF EXISTS apply_count_deltas(jsonb, jsonb);--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP CONSTRAINT "lti_resource_links_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP CONSTRAINT "lti_resource_links_installation_id_service_accounts_id_fkey";--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_actor_id_actors_id_fkey";--> statement-breakpoint
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "lti_contexts" DROP CONSTRAINT "lti_contexts_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "bundles" DROP CONSTRAINT "bundles_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "yjs_documents" DROP CONSTRAINT "yjs_documents_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "yjs_updates" DROP CONSTRAINT "yjs_updates_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "outcome" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "source" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "published_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_tenant_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE INDEX "notifications_organization_id_index" ON "notifications" ("organization_id");--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_QYI7Uec9x8OE_fkey" FOREIGN KEY ("tenant_id","installation_id") REFERENCES "service_accounts"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_GU6pTFeih4UJ_fkey" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "organizations"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_actor_id_service_accounts_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "service_accounts"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_check" CHECK (("channel_type" = 'organization' AND "role" IN ('admin', 'member')));--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_check" CHECK (("channel_type" = 'organization' AND "role" IN ('admin', 'member')));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_id_check" CHECK ("id" ~ '^[a-z0-9-]+$');--> statement-breakpoint
ALTER POLICY "attachments_tenant_policy" ON "attachments" TO public USING ("attachments"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
ALTER POLICY "bundles_tenant_policy" ON "bundles" TO public USING ("bundles"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
ALTER POLICY "yjs_documents_tenant_policy" ON "yjs_documents" TO public USING ("yjs_documents"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
ALTER POLICY "yjs_updates_tenant_policy" ON "yjs_updates" TO public USING ("yjs_updates"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));