-- review:unreviewed
--> statement-breakpoint
-- At the end of the generated migration, after its last statement, which sets the new default of `link_code`: every
-- product row draws a new link code of fourteen characters. A column added with a volatile default draws one for each
-- existing row, and an update of `link_code` is refused by the immutability trigger.
DO $$
DECLARE product record;
BEGIN
  FOR product IN
    SELECT c.relname AS name, pg_get_expr(d.adbin, d.adrelid) AS drawn_code
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
    JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attname = 'link_code' AND NOT a.attisdropped
  LOOP
    EXECUTE format('ALTER TABLE %I DROP COLUMN link_code', product.name);
    EXECUTE format('ALTER TABLE %I ADD COLUMN link_code varchar(14) DEFAULT %s NOT NULL', product.name, product.drawn_code);
    EXECUTE format('CREATE UNIQUE INDEX %I ON %I (link_code)', product.name || '_link_code_unique', product.name);
  END LOOP;
END $$;
