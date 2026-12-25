ALTER TABLE "attachments" ALTER COLUMN "seq" SET DEFAULT -random(1, 9007199254740990);--> statement-breakpoint
ALTER TABLE "bundles" ALTER COLUMN "seq" SET DEFAULT -random(1, 9007199254740990);--> statement-breakpoint
-- A row CDC never stamped takes a seq of its own: every such row held 0.
UPDATE "attachments" SET "seq" = -random(1, 9007199254740990) WHERE "seq" = 0;--> statement-breakpoint
UPDATE "bundles" SET "seq" = -random(1, 9007199254740990) WHERE "seq" = 0;
