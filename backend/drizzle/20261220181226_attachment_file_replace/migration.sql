ALTER TABLE "attachments" ADD COLUMN "file_replaced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "file_replaced_by" uuid;--> statement-breakpoint
ALTER TABLE "deleted_storage" ADD COLUMN "replaced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_file_replaced_by_actors_id_fkey" FOREIGN KEY ("file_replaced_by") REFERENCES "actors"("id") ON DELETE SET NULL;