-- Every product row without a description gets the empty one, and the generated path of every channel becomes `NOT NULL`: drizzle-kit
-- writes no statement for a generated column. The tables come from the catalog, an app's own included. `USER` identifies no trigger
-- by name: a database built from nothing has none yet when this runs.
DO $$
DECLARE entity_table regclass;
BEGIN
  FOR entity_table IN
    SELECT c.oid::regclass FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND a.attname = 'stx' AND a.attnotnull AND NOT a.attisdropped
  LOOP
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', entity_table);
    EXECUTE format('UPDATE %s SET description = '''' WHERE description IS NULL', entity_table);
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', entity_table);
  END LOOP;

  FOR entity_table IN
    SELECT c.oid::regclass FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND a.attname = 'path' AND a.attgenerated = 's' AND NOT a.attisdropped
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER COLUMN path SET NOT NULL', entity_table);
  END LOOP;
END $$;--> statement-breakpoint
-- A passkey that reported no transports, and an OAuth client that asked for no scopes, hold the empty list.
UPDATE "passkeys" SET "transports" = '{}' WHERE "transports" IS NULL;--> statement-breakpoint
UPDATE "oauth_clients" SET "requested_scopes" = '{}' WHERE "requested_scopes" IS NULL;--> statement-breakpoint
ALTER TABLE "invitations" DROP COLUMN "declined_at";--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "description" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "passkeys" ALTER COLUMN "transports" SET DEFAULT '{}'::varchar(255)[];--> statement-breakpoint
ALTER TABLE "passkeys" ALTER COLUMN "transports" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bundles" ALTER COLUMN "description" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_clients" ALTER COLUMN "requested_scopes" SET DEFAULT '{}'::varchar[];--> statement-breakpoint
ALTER TABLE "oauth_clients" ALTER COLUMN "requested_scopes" SET NOT NULL;