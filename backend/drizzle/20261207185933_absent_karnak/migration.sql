ALTER TABLE "organizations" DROP CONSTRAINT "organizations_slug_key";--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_tenant_id_slug_key" UNIQUE("tenant_id","slug");