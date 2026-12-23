-- review:unreviewed
-- At the top of the generated migration, before its first statement: the generated
-- `ADD CONSTRAINT "organizations_slug_key"` and `"organizations_slug_check"` fail on a duplicate or mixed-case slug.
-- Before the slug key and check: an organization's slug is its name in the URL, lowercase, unique across tenants and never
-- UUID-shaped. A tenant holds one organization, so lowercasing breaks no key per tenant.
UPDATE "organizations" SET "slug" = lower("slug") WHERE "slug" <> lower("slug");--> statement-breakpoint
-- The URL reads a UUID in a slug position as an id.
UPDATE "organizations" SET "slug" = 'organization-' || right("id"::text, 12)
WHERE "slug" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';--> statement-breakpoint
-- The oldest organization keeps a shared slug; each other one takes the first free numeric suffix from -2.
DO $$
DECLARE duplicate record;
DECLARE suffix int;
BEGIN
  FOR duplicate IN
    SELECT id, slug FROM (
      SELECT id, slug, row_number() OVER (PARTITION BY slug ORDER BY created_at, id) AS place FROM "organizations"
    ) ranked
    WHERE place > 1 ORDER BY slug, place
  LOOP
    suffix := 2;
    WHILE EXISTS (SELECT 1 FROM "organizations" WHERE slug = left(duplicate.slug, 240) || '-' || suffix) LOOP
      suffix := suffix + 1;
    END LOOP;
    UPDATE "organizations" SET slug = left(duplicate.slug, 240) || '-' || suffix WHERE id = duplicate.id;
  END LOOP;
END $$;--> statement-breakpoint
