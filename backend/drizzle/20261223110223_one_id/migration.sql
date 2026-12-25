-- One id: a tenant's id becomes its organization's id, and every row carries organization_id alone. One transaction:
-- the hand-written steps fill the new columns while organizations.tenant_id still maps a tenant to its organization.
-- The first statement of the release inserts a bulk write row: CDC records no change of the fills below.
-- (a) A tenant's new id is its organization's id: stop when one has none.
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(t."id", ', ' ORDER BY t."id") INTO missing FROM "tenants" t
  WHERE NOT EXISTS (SELECT 1 FROM "organizations" o WHERE o."tenant_id" = t."id");
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Tenants without an organization: %. Create its organization or remove the tenant, then migrate again', missing;
  END IF;
END $$;--> statement-breakpoint
-- The side effects create these again at the end of the release, with an organization id: a changed signature or result needs the drop.
DROP FUNCTION IF EXISTS "find_shared_row"(varchar);--> statement-breakpoint
DROP FUNCTION IF EXISTS "remove_due_tenant"(varchar);--> statement-breakpoint
-- The planner statistics paired tenant_id with organization_id.
DO $$
DECLARE statistics name;
BEGIN
  FOR statistics IN SELECT stxname FROM pg_statistic_ext
    WHERE stxnamespace = 'public'::regnamespace AND stxname LIKE '%\_tenant\_organization\_stats'
  LOOP
    EXECUTE format('DROP STATISTICS public.%I', statistics);
  END LOOP;
END $$;--> statement-breakpoint
-- Each tenant policy compares organization_id before tenant_id goes: a policy holds the column it reads.
DO $$
DECLARE policy record;
BEGIN
  FOR policy IN SELECT c.relname, p.polname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
    WHERE c.relnamespace = 'public'::regnamespace AND p.polname = c.relname || '_tenant_policy'
  LOOP
    EXECUTE format(
      'ALTER POLICY %I ON public.%I TO public USING (organization_id = (SELECT NULLIF(current_setting(%L, true), %L)::uuid))',
      policy.polname, policy.relname, 'app.organization_id', ''
    );
  END LOOP;
END $$;--> statement-breakpoint
-- (d) An activity of a tenant row, an API key, a service account or an OAuth client names its tenant only: it takes the
-- organization. An activity of a removed tenant keeps no organization. Activities are append-only, so the trigger steps aside
-- for this one statement. A deleted_storage row names its organization wherever it names a tenant: it needs no fill.
ALTER TABLE "activities" DISABLE TRIGGER "activities_immutable_keys_trigger";--> statement-breakpoint
UPDATE "activities" a SET "organization_id" = o."id" FROM "organizations" o
WHERE a."organization_id" IS NULL AND a."tenant_id" = o."tenant_id";--> statement-breakpoint
ALTER TABLE "activities" ENABLE TRIGGER "activities_immutable_keys_trigger";--> statement-breakpoint
-- (c) The six tables that named only their tenant take its organization's id. Their immutability triggers fix tenant_id,
-- which the fill leaves alone.
ALTER TABLE "api_keys" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "identities" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
UPDATE "api_keys" r SET "organization_id" = o."id" FROM "organizations" o WHERE r."tenant_id" = o."tenant_id";--> statement-breakpoint
UPDATE "connections" r SET "organization_id" = o."id" FROM "organizations" o WHERE r."tenant_id" = o."tenant_id";--> statement-breakpoint
UPDATE "identities" r SET "organization_id" = o."id" FROM "organizations" o WHERE r."tenant_id" = o."tenant_id";--> statement-breakpoint
UPDATE "oauth_clients" r SET "organization_id" = o."id" FROM "organizations" o WHERE r."tenant_id" = o."tenant_id";--> statement-breakpoint
UPDATE "service_accounts" r SET "organization_id" = o."id" FROM "organizations" o WHERE r."tenant_id" = o."tenant_id";--> statement-breakpoint
UPDATE "tokens" r SET "organization_id" = o."id" FROM "organizations" o WHERE r."tenant_id" = o."tenant_id";--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "connections" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "service_accounts" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
-- (e) The tenant's new id, filled while organizations.tenant_id still names it; the key moves to it below.
ALTER TABLE "tenants" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
UPDATE "tenants" t SET "organization_id" = o."id" FROM "organizations" o WHERE o."tenant_id" = t."id";--> statement-breakpoint
-- (g) Every OAuth grant, token and session names its tenant in a resource or audience, and the table holds every kind
-- together: all of them end at this release.
DELETE FROM "oidc_payloads";--> statement-breakpoint
-- (b, c, f) The keys, indexes and columns of tenant_id go; a CHECK or index on a dropped column goes with it.
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_Ytb3N4m0pWsH_fkey";--> statement-breakpoint
ALTER TABLE "tokens" DROP CONSTRAINT "tokens_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "lti_contexts" DROP CONSTRAINT "lti_contexts_GWuG77TCefJB_fkey";--> statement-breakpoint
ALTER TABLE "bundles" DROP CONSTRAINT "bundles_PnjArP7DCkuo_fkey";--> statement-breakpoint
ALTER TABLE "connections" DROP CONSTRAINT "connections_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP CONSTRAINT "lti_resource_links_jzaKxRic30uH_fkey";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP CONSTRAINT "lti_resource_links_QYI7Uec9x8OE_fkey";--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_Yt9Bq6Kr3lB9_fkey";--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_Yta3VHtyCTj4_fkey";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_GU6pTFeih4UJ_fkey";--> statement-breakpoint
ALTER TABLE "oauth_clients" DROP CONSTRAINT "oauth_clients_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_tenant_id_actor_id_service_accounts_tenant_id_id_fkey";--> statement-breakpoint
ALTER TABLE "service_accounts" DROP CONSTRAINT "service_accounts_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "identities" DROP CONSTRAINT "identities_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "yjs_documents" DROP CONSTRAINT "yjs_documents_HY8MgE0sbYNM_fkey";--> statement-breakpoint
ALTER TABLE "yjs_updates" DROP CONSTRAINT "yjs_updates_Yt7qMI3dLu4u_fkey";--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_tenant_email_ctx";--> statement-breakpoint
ALTER TABLE "service_accounts" DROP CONSTRAINT "service_accounts_tenant_id_unique";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_tenant_id_key";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_tenant_id_unique";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT "organizations_tenant_id_slug_key";--> statement-breakpoint
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_id_check";--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_unique_channel";--> statement-breakpoint
DROP INDEX "lti_contexts_tenant_id_issuer_context_id_idx";--> statement-breakpoint
DROP INDEX "connections_tenant_id_idx";--> statement-breakpoint
DROP INDEX "connections_tenant_id_kind_idx";--> statement-breakpoint
DROP INDEX "memberships_tenant_id_idx";--> statement-breakpoint
DROP INDEX "memberships_org_user_tenant_idx";--> statement-breakpoint
DROP INDEX "api_keys_tenant_id_idx";--> statement-breakpoint
DROP INDEX "service_accounts_tenant_id_idx";--> statement-breakpoint
DROP INDEX "identities_lti_tenant_subject_idx";--> statement-breakpoint
DROP INDEX "idx_yjs_updates_tenant";--> statement-breakpoint
DROP INDEX "attachments_tenant_id_index";--> statement-breakpoint
DROP INDEX "bundles_tenant_id_index";--> statement-breakpoint
DROP INDEX "invitations_tenant_id_idx";--> statement-breakpoint
DROP INDEX "idx_yjs_docs_tenant";--> statement-breakpoint
ALTER TABLE "tokens" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "connections" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "oauth_clients" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "api_keys" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "service_accounts" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "identities" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "activities" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "attachments" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "lti_contexts" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "bundles" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "deleted_storage" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "invitations" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "memberships" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "notifications" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "yjs_documents" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "yjs_updates" DROP COLUMN "tenant_id";--> statement-breakpoint
-- (e) The tenant's key moves to its organization's id: every key to the old id went above.
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_pkey";--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "tenants" RENAME COLUMN "organization_id" TO "id";--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_pkey" PRIMARY KEY ("id");--> statement-breakpoint
-- The keys and indexes on organization_id, and the policies again as Drizzle writes them.
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_email_ctx" UNIQUE("organization_id","email","channel_id");--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_organization_id_unique" UNIQUE("organization_id","id");--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_unique_channel" UNIQUE("organization_id","user_id","channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lti_contexts_organization_id_issuer_context_id_idx" ON "lti_contexts" ("organization_id","issuer","context_id");--> statement-breakpoint
CREATE INDEX "connections_organization_id_idx" ON "connections" ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_organization_id_kind_idx" ON "connections" ("organization_id","kind") WHERE "kind" = 'sso';--> statement-breakpoint
CREATE INDEX "memberships_org_user_idx" ON "memberships" ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "api_keys_organization_id_idx" ON "api_keys" ("organization_id");--> statement-breakpoint
CREATE INDEX "service_accounts_organization_id_idx" ON "service_accounts" ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identities_lti_organization_subject_idx" ON "identities" ("organization_id","provider","subject") WHERE "kind" = 'lti';--> statement-breakpoint
CREATE INDEX "idx_yjs_updates_org" ON "yjs_updates" ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_accounts_oauth_client_idx" ON "service_accounts" ("organization_id","oauth_client_id");--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_ulcEO8xUJ6Pk_fkey" FOREIGN KEY ("organization_id","installation_id") REFERENCES "service_accounts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_id_tenants_id_fkey" FOREIGN KEY ("id") REFERENCES "tenants"("id");--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_hlwUhpuNepPA_fkey" FOREIGN KEY ("organization_id","actor_id") REFERENCES "service_accounts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "yjs_documents" ADD CONSTRAINT "yjs_documents_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "yjs_updates" ADD CONSTRAINT "yjs_updates_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_subject_check" CHECK (("email" IS NULL) <> ("organization_id" IS NULL));--> statement-breakpoint
ALTER POLICY "attachments_tenant_policy" ON "attachments" TO public USING ("attachments"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
ALTER POLICY "bundles_tenant_policy" ON "bundles" TO public USING ("bundles"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
ALTER POLICY "yjs_documents_tenant_policy" ON "yjs_documents" TO public USING ("yjs_documents"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));--> statement-breakpoint
ALTER POLICY "yjs_updates_tenant_policy" ON "yjs_updates" TO public USING ("yjs_updates"."organization_id" = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid));
