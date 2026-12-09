-- Partitioned tables leave partitioning: the nightly retention run deletes their aged rows. Drizzle's change of each
-- primary key to (id) and of created_at to timestamptz below fails on a partitioned table, so each partitioned table of
-- the public schema is first copied into a plain table under its name, which takes over its owner, keys, indexes,
-- triggers, policies and row security. Grants stay behind: the release step grants each table again.
DO $$
DECLARE
  tbls text[];
  tbl text;
  ddl text;
  owner_name text;
  rls_enabled boolean;
  rls_forced boolean;
  pk_def text;
  fk_defs text[];
  idx_defs text[];
  trg_defs text[];
  pol_defs text[];
BEGIN
  SELECT COALESCE(array_agg(c.relname::text), '{}') INTO tbls
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'p';
  FOREACH tbl IN ARRAY tbls LOOP
    SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity INTO owner_name, rls_enabled, rls_forced
      FROM pg_class c
      WHERE c.oid = format('public.%I', tbl)::regclass;

    -- Captured before the rename, so each definition names the final table
    SELECT format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', tbl, con.conname, pg_get_constraintdef(con.oid)) INTO pk_def
      FROM pg_constraint con
      WHERE con.conrelid = format('public.%I', tbl)::regclass AND con.contype = 'p';
    SELECT COALESCE(array_agg(format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', tbl, con.conname, pg_get_constraintdef(con.oid))), '{}')
      INTO fk_defs
      FROM pg_constraint con
      WHERE con.conrelid = format('public.%I', tbl)::regclass AND con.contype = 'f';
    -- The index of a partitioned table is defined ON ONLY the parent
    SELECT COALESCE(array_agg(replace(pg_get_indexdef(i.indexrelid), ' ON ONLY ', ' ON ')), '{}') INTO idx_defs
      FROM pg_index i
      WHERE i.indrelid = format('public.%I', tbl)::regclass
        AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid);
    SELECT COALESCE(array_agg(pg_get_triggerdef(t.oid)), '{}') INTO trg_defs
      FROM pg_trigger t
      WHERE t.tgrelid = format('public.%I', tbl)::regclass AND NOT t.tgisinternal;
    SELECT COALESCE(array_agg(format('CREATE POLICY %I ON public.%I AS %s FOR %s TO %s%s%s', p.polname, tbl,
        CASE WHEN p.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
        CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END,
        CASE WHEN p.polroles = '{0}' THEN 'public' ELSE (SELECT string_agg(quote_ident(r.rolname), ', ') FROM pg_roles r WHERE r.oid = ANY(p.polroles)) END,
        CASE WHEN p.polqual IS NOT NULL THEN ' USING (' || pg_get_expr(p.polqual, p.polrelid) || ')' ELSE '' END,
        CASE WHEN p.polwithcheck IS NOT NULL THEN ' WITH CHECK (' || pg_get_expr(p.polwithcheck, p.polrelid) || ')' ELSE '' END)), '{}')
      INTO pol_defs
      FROM pg_policy p
      WHERE p.polrelid = format('public.%I', tbl)::regclass;

    EXECUTE format('ALTER TABLE public.%I RENAME TO %I', tbl, tbl || '_old');
    EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING ALL EXCLUDING INDEXES)', tbl, tbl || '_old');
    EXECUTE format('INSERT INTO public.%I SELECT * FROM public.%I', tbl, tbl || '_old');
    -- Drops the partitions with it and frees the key and index names for the replay
    EXECUTE format('DROP TABLE public.%I', tbl || '_old');

    EXECUTE pk_def;
    FOREACH ddl IN ARRAY fk_defs LOOP EXECUTE ddl; END LOOP;
    FOREACH ddl IN ARRAY idx_defs LOOP EXECUTE ddl; END LOOP;
    FOREACH ddl IN ARRAY trg_defs LOOP EXECUTE ddl; END LOOP;
    FOREACH ddl IN ARRAY pol_defs LOOP EXECUTE ddl; END LOOP;
    EXECUTE format('ALTER TABLE public.%I OWNER TO %I', tbl, owner_name);
    IF rls_enabled THEN EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl); END IF;
    IF rls_forced THEN EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl); END IF;
    RAISE NOTICE '% flattened to a plain table', tbl;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT "activities_pkey";--> statement-breakpoint
ALTER TABLE "activities" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "seen_by" DROP CONSTRAINT "seen_by_pkey";--> statement-breakpoint
ALTER TABLE "seen_by" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_pkey";--> statement-breakpoint
ALTER TABLE "notifications" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "seen_by" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone USING "created_at"::timestamp with time zone;--> statement-breakpoint
CREATE INDEX "notifications_created_at_index" ON "notifications" ("created_at");--> statement-breakpoint
CREATE INDEX "seen_by_created_at_index" ON "seen_by" ("created_at");