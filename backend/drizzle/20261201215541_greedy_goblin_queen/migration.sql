CREATE TABLE "active_days" (
	"user_id" uuid,
	"organization_id" uuid,
	"last_day" date NOT NULL,
	"previous_day" date,
	CONSTRAINT "active_days_pkey" PRIMARY KEY("user_id","organization_id")
);
--> statement-breakpoint
ALTER TABLE "actors" ADD COLUMN "last_active_day" date;--> statement-breakpoint
ALTER TABLE "actors" ADD COLUMN "previous_active_day" date;--> statement-breakpoint
CREATE INDEX "active_days_organization_index" ON "active_days" ("organization_id");--> statement-breakpoint
ALTER TABLE "active_days" ADD CONSTRAINT "active_days_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "active_days" ADD CONSTRAINT "active_days_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;