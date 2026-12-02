CREATE TABLE "bundles" (
	"id" uuid PRIMARY KEY,
	"entity_type" varchar DEFAULT 'bundle' NOT NULL,
	"tenant_id" varchar(24) NOT NULL,
	"name" varchar(255) DEFAULT 'New bundle' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	"stx" jsonb NOT NULL,
	"description" varchar(1000000) DEFAULT '',
	"keywords" varchar(1000000) DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"public" boolean DEFAULT false NOT NULL,
	"seq" bigint DEFAULT 0 NOT NULL,
	"status" varchar DEFAULT 'draft' NOT NULL,
	"scope" jsonb NOT NULL,
	"volumes" jsonb NOT NULL,
	"assemblies" jsonb DEFAULT '{}' NOT NULL,
	"bucket_name" varchar(255) NOT NULL,
	"keys" jsonb DEFAULT '{}' NOT NULL,
	"file_count" integer DEFAULT 0 NOT NULL,
	"files_missing" integer DEFAULT 0 NOT NULL,
	"total_bytes" bigint DEFAULT 0 NOT NULL,
	"ready_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"failure" varchar,
	"organization_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "bundles_organization_id_index" ON "bundles" ("organization_id");--> statement-breakpoint
CREATE INDEX "bundles_organization_id_seq_index" ON "bundles" ("organization_id","seq");--> statement-breakpoint
CREATE INDEX "bundles_tenant_id_index" ON "bundles" ("tenant_id");--> statement-breakpoint
CREATE INDEX "bundles_created_by_index" ON "bundles" ("created_by","organization_id");--> statement-breakpoint
CREATE INDEX "bundles_updated_by_index" ON "bundles" ("updated_by");--> statement-breakpoint
CREATE INDEX "bundles_deleted_at_index" ON "bundles" ("deleted_at") WHERE "deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "bundles_organization_id_created_at_index" ON "bundles" ("organization_id","created_at","id");--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_created_by_actors_id_fkey" FOREIGN KEY ("created_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_updated_by_actors_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_deleted_by_actors_id_fkey" FOREIGN KEY ("deleted_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_PnjArP7DCkuo_fkey" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "organizations"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "bundles_tenant_policy" ON "bundles" AS PERMISSIVE FOR ALL TO public USING (
    
  COALESCE((SELECT current_setting('app.tenant_id', true)), '') != ''
  AND "bundles"."tenant_id" = (SELECT current_setting('app.tenant_id', true))

    AND ("bundles"."deleted_at" IS NULL OR (SELECT current_setting('app.include_deleted', true)) = 'true')
  );