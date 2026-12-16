-- review:reviewed by:flipvanhaaren (2026-12-16, 0cdb62de)
-- One sorted line per schema object, its name and its definition: diff the output of two databases.
-- Column order, oids and the migrations table are left out, so a database migrated through a long history and one
-- built from a baseline print the same lines when their schemas agree.
\pset format unaligned
\pset tuples_only on
WITH schemas AS (
  SELECT oid, nspname FROM pg_namespace
  WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND nspname NOT LIKE 'pg_temp%'
    AND nspname NOT LIKE 'pg_toast_temp%' AND nspname NOT LIKE 'drizzle%'
),
rels AS (
  SELECT s.nspname || '.' || c.relname AS name, c.*
  FROM pg_class c JOIN schemas s ON s.oid = c.relnamespace
),
acl AS (
  SELECT r.oid, string_agg(a::text, ',' ORDER BY a::text) AS items FROM rels r, unnest(r.relacl) a GROUP BY r.oid
)
SELECT line FROM (
  SELECT 'schema ' || n.nspname || ' owner=' || pg_get_userbyid(n.nspowner)
    || ' acl=' || COALESCE((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(n.nspacl) a), '') AS line
  FROM pg_namespace n JOIN schemas s ON s.oid = n.oid
  UNION ALL
  SELECT 'extension ' || extname FROM pg_extension
  UNION ALL
  SELECT 'relation ' || r.name || ' kind=' || r.relkind::text || ' persistence=' || r.relpersistence::text
    || ' owner=' || pg_get_userbyid(r.relowner) || ' rls=' || r.relrowsecurity::text || ' forced=' || r.relforcerowsecurity
    || ' replica=' || r.relreplident::text || ' acl=' || COALESCE(acl.items, '')
  FROM rels r LEFT JOIN acl ON acl.oid = r.oid
  WHERE r.relkind IN ('r', 'p', 'v', 'm', 'S', 'f') AND NOT r.relispartition
  UNION ALL
  SELECT 'column ' || r.name || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
    || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
    || COALESCE(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
    || CASE WHEN a.attgenerated <> '' THEN ' generated' ELSE '' END
    || CASE WHEN a.attidentity <> '' THEN ' identity ' || a.attidentity::text ELSE '' END
    || COALESCE(' acl=' || (SELECT string_agg(x::text, ',' ORDER BY x::text) FROM unnest(a.attacl) x), '')
  FROM rels r JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE r.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT r.relispartition
  UNION ALL
  SELECT 'constraint ' || r.name || ' ' || con.conname || ' ' || pg_get_constraintdef(con.oid)
  FROM pg_constraint con JOIN rels r ON r.oid = con.conrelid
  UNION ALL
  SELECT 'index ' || pg_get_indexdef(i.indexrelid)
  FROM pg_index i JOIN rels r ON r.oid = i.indrelid AND NOT r.relispartition
  UNION ALL
  SELECT 'trigger ' || pg_get_triggerdef(t.oid) || CASE t.tgenabled WHEN 'D' THEN ' disabled' ELSE '' END
  FROM pg_trigger t JOIN rels r ON r.oid = t.tgrelid AND NOT r.relispartition
  WHERE NOT t.tgisinternal
  UNION ALL
  SELECT 'policy ' || r.name || ' ' || p.polname || ' ' || p.polcmd::text || ' permissive=' || p.polpermissive::text
    || ' roles=' || array_to_string(ARRAY(SELECT CASE WHEN x = 0 THEN 'public' ELSE pg_get_userbyid(x) END
      FROM unnest(p.polroles) x ORDER BY 1), ',')
    || COALESCE(' using ' || pg_get_expr(p.polqual, p.polrelid), '')
    || COALESCE(' check ' || pg_get_expr(p.polwithcheck, p.polrelid), '')
  FROM pg_policy p JOIN rels r ON r.oid = p.polrelid
  UNION ALL
  SELECT 'routine ' || s.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') '
    || pg_get_function_result(p.oid) || ' owner=' || pg_get_userbyid(p.proowner) || ' definer=' || p.prosecdef::text
    || ' config=' || COALESCE(array_to_string(p.proconfig, ';'), '') || ' body=' || md5(p.prosrc)
    || ' acl=' || COALESCE((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a), '')
  FROM pg_proc p JOIN schemas s ON s.oid = p.pronamespace
  UNION ALL
  SELECT 'publication ' || pub.pubname || ' ' || pt.schemaname || '.' || pt.tablename || COALESCE(' where ' || pt.rowfilter, '')
  FROM pg_publication pub JOIN pg_publication_tables pt ON pt.pubname = pub.pubname
  UNION ALL
  SELECT 'default-acl ' || pg_get_userbyid(d.defaclrole) || ' ' || d.defaclobjtype::text || ' '
    || COALESCE((SELECT nspname FROM pg_namespace WHERE oid = d.defaclnamespace), '*') || ' '
    || (SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(d.defaclacl) a)
  FROM pg_default_acl d
) lines
ORDER BY line;
