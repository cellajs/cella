-- review:unreviewed
-- PART 1. At the top of the generated migration, before its first statement.
-- Then delete from the generated statements: each `ADD COLUMN "organization_id" uuid` on api_keys, connections,
-- identities, oauth_clients, service_accounts and tokens (part 1 adds and fills them), and
-- `ALTER TABLE "tenants" ALTER COLUMN "id" SET DATA TYPE uuid` (part 2 moves the key).
-- Move above the first generated `DROP COLUMN "tenant_id"`: the drop of a constraint or index that keeps its name
-- while tenant_id leaves its columns (`memberships_unique_channel`, and the same in an app table).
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
-- organization. An activity of a removed tenant keeps no organization. Activities are append-only, so the table's triggers step
-- aside for this one statement. `USER` identifies none by name: a database built from nothing has no trigger yet when this runs.
-- A deleted_storage row names its organization wherever it names a tenant: it needs no fill.
ALTER TABLE "activities" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "activities" a SET "organization_id" = o."id" FROM "organizations" o
WHERE a."organization_id" IS NULL AND a."tenant_id" = o."tenant_id";--> statement-breakpoint
ALTER TABLE "activities" ENABLE TRIGGER USER;--> statement-breakpoint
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

-- PART 2. After the last generated `DROP COLUMN "tenant_id"`, before the first generated ADD CONSTRAINT or CREATE INDEX.
-- (e) The tenant's key moves to its organization's id: every key to the old id went above.
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_pkey";--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "tenants" RENAME COLUMN "organization_id" TO "id";--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_pkey" PRIMARY KEY ("id");--> statement-breakpoint
