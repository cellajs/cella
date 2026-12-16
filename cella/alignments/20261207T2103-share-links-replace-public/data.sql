-- review:reviewed by:flipvanhaaren (2026-12-16, d5903892)
-- At the top of the generated migration, before its first statement: each channel table's `<table>_code_trigger`
-- depends on the column `code` the migration drops, and CASCADE drops every one of them with their function.
DROP FUNCTION IF EXISTS assign_channel_code() CASCADE;--> statement-breakpoint
DROP FUNCTION IF EXISTS next_channel_code(varchar, varchar, uuid);--> statement-breakpoint
