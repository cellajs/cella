ALTER TABLE "attachments" ADD COLUMN "share_code" varchar(12);--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "shared_by" uuid;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "share_ends_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "attachments_share_code_index" ON "attachments" ("share_code") WHERE "share_code" is not null;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_shared_by_actors_id_fkey" FOREIGN KEY ("shared_by") REFERENCES "actors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_shared_check" CHECK ("shared" = ("share_code" is not null));