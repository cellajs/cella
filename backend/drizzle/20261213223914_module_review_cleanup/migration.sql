-- A bundle starts as `building`: the `pending` status is gone, and a bundle that never started fails by the idle check.
UPDATE "bundles" SET "status" = 'building' WHERE "status" = 'pending';--> statement-breakpoint
-- A tenant holds one organization, so no quota counts it: a stored patch that names the key loses it.
UPDATE "tenants" SET "restrictions" = "restrictions" #- '{quotas,organization}' WHERE "restrictions" #> '{quotas,organization}' IS NOT NULL;--> statement-breakpoint
DROP INDEX "attachments_organization_id_index";--> statement-breakpoint
DROP INDEX "attachments_group_id_index";--> statement-breakpoint
DROP INDEX "bundles_organization_id_index";--> statement-breakpoint
DROP INDEX "bundles_organization_id_created_at_index";--> statement-breakpoint
DROP INDEX "organizations_name_index";--> statement-breakpoint
DROP INDEX "organizations_created_at_index";--> statement-breakpoint
ALTER TABLE "bundles" DROP COLUMN "ready_at";--> statement-breakpoint
ALTER TABLE "bundles" DROP COLUMN "failure";--> statement-breakpoint
ALTER TABLE "bundles" ALTER COLUMN "status" SET DEFAULT 'building';