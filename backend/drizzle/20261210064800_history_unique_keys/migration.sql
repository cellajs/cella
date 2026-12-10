-- One seen mark per user and product: the earliest stays.
DELETE FROM seen_by a USING seen_by b
  WHERE a.user_id = b.user_id AND a.product_id = b.product_id AND (a.created_at, a.id) > (b.created_at, b.id);--> statement-breakpoint
-- One notification per recipient and subject: the earliest stays.
DELETE FROM notifications a USING notifications b
  WHERE a.user_id = b.user_id AND a.subject_id = b.subject_id AND (a.created_at, a.id) > (b.created_at, b.id);--> statement-breakpoint
DROP INDEX "notifications_subject_index";--> statement-breakpoint
DROP INDEX "activities_org_id_index";--> statement-breakpoint
DROP INDEX "activities_entity_type_subject_id_index";--> statement-breakpoint
DROP INDEX "seen_by_user_product_index";--> statement-breakpoint
ALTER TABLE "seen_by" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "seen_by" ADD PRIMARY KEY ("user_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_user_subject_index" ON "notifications" ("user_id","subject_id");