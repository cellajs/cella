-- review:reviewed by:flipvanhaaren (2026-12-16, e1ad9a99)
-- At the top of the generated migration, before its first statement: a tenant holds one organization, so no quota
-- counts it, and a stored restrictions patch that names the key loses it.
UPDATE "tenants" SET "restrictions" = "restrictions" #- '{quotas,organization}' WHERE "restrictions" #> '{quotas,organization}' IS NOT NULL;--> statement-breakpoint
