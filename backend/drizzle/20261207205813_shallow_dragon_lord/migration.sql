-- Each channel table's <table>_code_trigger reads the column dropped below: CASCADE drops them with their function.
DROP FUNCTION IF EXISTS assign_channel_code() CASCADE;--> statement-breakpoint
DROP FUNCTION IF EXISTS next_channel_code(varchar, varchar, uuid);--> statement-breakpoint
DROP TABLE "channel_codes";--> statement-breakpoint
DROP TABLE "product_number_moves";--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN "code";