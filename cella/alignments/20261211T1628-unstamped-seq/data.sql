-- review:reviewed by:flipvanhaaren (2026-12-16, fa38c8a1)
-- At the end of the generated migration, one statement for each product table of the app, after the line that sets
-- the table's new default: every row CDC never stamped held `seq` 0 and takes a value of its own.
UPDATE "attachments" SET "seq" = -random(1, 9007199254740990) WHERE "seq" = 0;--> statement-breakpoint
UPDATE "bundles" SET "seq" = -random(1, 9007199254740990) WHERE "seq" = 0;
