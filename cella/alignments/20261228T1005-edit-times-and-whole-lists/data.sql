-- review:unreviewed
-- At the end of the generated migration, after the statement that drops `activities.stx` (put `--> statement-breakpoint`
-- between the two). Every product row keeps the edit time of each field as epoch milliseconds, and loses the two writer ids.
-- A field time that is no clock string of at most 15 digits goes, and the next edit of that field wins. A row converted
-- before stays as it is. The tables come from the catalog, an app's own product tables included: `NOT NULL` leaves out
-- `activities.stx`. `USER` identifies no trigger by name: a database built from nothing has none yet when this runs.
DO $$
DECLARE product_table regclass;
BEGIN
  FOR product_table IN
    SELECT c.oid::regclass FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND a.attname = 'stx' AND a.attnotnull AND NOT a.attisdropped
  LOOP
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', product_table);
    EXECUTE format($sql$
      UPDATE %s t SET stx = jsonb_build_object('fieldTimestamps', COALESCE((
        SELECT jsonb_object_agg(field.key, split_part(field.value, ':', 1)::bigint)
        FROM jsonb_each_text(t.stx -> 'fieldTimestamps') field
        WHERE field.value ~ '^[0-9]{1,15}(:|$)'
      ), '{}'::jsonb))
    $sql$, product_table);
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', product_table);
  END LOOP;
END $$;
