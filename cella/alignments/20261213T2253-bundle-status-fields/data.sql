-- review status:unreviewed
-- At the top of the generated migration, before its first statement: a bundle starts as `building`, and one that
-- never started fails by the idle check.
UPDATE "bundles" SET "status" = 'building' WHERE "status" = 'pending';--> statement-breakpoint
