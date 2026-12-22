-- review:unreviewed
-- At the top of the generated migration, before its first statement: notifications of a removed tenant go before the
-- table gets its key to the organization.
DELETE FROM "notifications" n WHERE NOT EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = n."organization_id" AND o."tenant_id" = n."tenant_id");--> statement-breakpoint
-- Below it: a function of earlier migration folders that no side effect creates, which the release check rejects.
DROP FUNCTION IF EXISTS apply_count_deltas(jsonb, jsonb);--> statement-breakpoint
