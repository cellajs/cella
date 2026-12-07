import { getTableName } from 'drizzle-orm';
import { appConfig, toColumnName, visitorViews } from 'shared';
import {
  adminOnlyTruncateTriggerName,
  adminOnlyWriteTriggerName,
  allAdminOnlyWriteTables,
  allImmutabilityTables,
  immutableKeysTriggerName,
} from '#/db/immutability-triggers';
import { membershipRuleTriggers } from '#/db/membership-rules';
import { partitionConfigs } from '#/db/retention-rules';
import { tenantPolicyName } from '#/db/rls-helpers';
import { publicationRowFilter } from '#/db/utils/publication-filter';
import { shareColumns } from '#/db/utils/share-columns';
import { jobsSchema } from '#/lib/pg-boss';
import { entityTables, resourceTables } from '#/tables';
import { cdcPublicationName } from '../../../cdc/src/constants';
import type { SideEffectBlock, SideEffectProducer } from '../types';
import { boundHostTriggers } from './10-bound-hosts.migration';
import { deletionQueueTriggers } from './10-deletion-queue.migration';
import { retentionProcedure } from './10-retention.migration';
import { classifyRlsTables, runtimeFunctions, runtimeGrantsSql } from './10-rls.migration';
import { loggedAgainTables, unloggedTables } from './10-unlogged.migration';
import { assignNumberFunctionName } from './20-product-numbering.migration';

const PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const;

/**
 * Definer functions in public the runtime role may execute, each with its reason; the verify refuses EXECUTE on any
 * other. Each runs as `admin_role` with `search_path` pinned, which the verify asserts, and checks its own input.
 */
const runtimeDefinerFunctions = [
  // Removes a tenant only when it is due, read again under the row lock; the runtime role holds no DELETE on tenants.
  'remove_due_tenant',
  // Finds the row a share code opens across tenants: the short link names no tenant, and the runtime role reads product
  // tables only inside one. It answers tenant, type and id for an exact code, and the read under that tenant decides.
  'find_shared_row',
];

/**
 * Definer trigger functions, each with its reason: each fills a table of `definerFedTables`, which the runtime role may
 * not write. A trigger fires its function without EXECUTE, and PostgreSQL calls a trigger function only as a trigger.
 */
const definerTriggerFunctions = [
  // Queues what a deleted entity row stored outside it: the hourly purge deletes the files a queued row names.
  ...deletionQueueTriggers.map(({ functionName }) => functionName),
  // Hands out the next number of a row's home channel: a counter set by hand would repeat or skip numbers.
  assignNumberFunctionName,
];

/** A `text[]` literal. Items go in unquoted, so each must be a plain identifier. */
function textArray(items: readonly string[]): string {
  const unsafe = items.find((item) => !/^\w+$/.test(item));
  if (unsafe !== undefined) throw new Error(`verify: '${unsafe}' is not a plain identifier`);
  return `'{${items.join(',')}}'::text[]`;
}

const inPublic = `relnamespace = 'public'::regnamespace`;

/** Each of `functions` in public runs as `admin_role` with `search_path` pinned, and PUBLIC may not execute it. */
const definerCheck = (functions: readonly string[]): string => `  missing := missing || ARRAY(
    SELECT 'definer:' || e.fn FROM unnest(${textArray(functions)}) AS e(fn)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.proname = e.fn AND p.prosecdef
        AND p.proowner = 'admin_role'::regrole AND 'search_path=public, pg_temp' = ANY (p.proconfig)
        AND NOT has_function_privilege('public', p.oid, 'EXECUTE')));`;

/**
 * The refusals for a login a service runs as, each finding named after it: no attribute, membership or object that
 * its grants cannot take back, no CREATE on the database or on a schema, no table privilege beyond DML in `public` or
 * the job store, and EXECUTE on no definer function beyond `definers`, each of which runs as `admin_role` with
 * `search_path` pinned.
 */
function loginRefusals(login: string, definers: readonly string[]): string {
  return `  missing := missing || ARRAY(
    SELECT 'role-attribute:${login}:' || a.attribute
    FROM pg_roles r CROSS JOIN LATERAL (VALUES ('superuser', r.rolsuper), ('bypassrls', r.rolbypassrls),
      ('createrole', r.rolcreaterole), ('createdb', r.rolcreatedb), ('replication', r.rolreplication)) AS a(attribute, held)
    WHERE r.rolname = '${login}' AND a.held);
  missing := missing || ARRAY(
    SELECT 'role-membership:${login}:' || roleid::regrole::text FROM pg_auth_members WHERE member = '${login}'::regrole);
  missing := missing || ARRAY(
    SELECT 'owned-by-${login}:' || o.name FROM (
      SELECT oid::regclass::text FROM pg_class WHERE relowner = '${login}'::regrole
      UNION ALL SELECT oid::regprocedure::text FROM pg_proc WHERE proowner = '${login}'::regrole
      UNION ALL SELECT oid::regtype::text FROM pg_type WHERE typowner = '${login}'::regrole AND typrelid = 0
      UNION ALL SELECT nspname::text FROM pg_namespace WHERE nspowner = '${login}'::regrole) AS o(name));
  missing := missing || ARRAY(
    SELECT 'schema-create:${login}:' || nspname FROM pg_namespace
    -- This session's temporary schema answers CREATE for any role with TEMP on the database.
    WHERE has_schema_privilege('${login}', oid, 'CREATE') AND oid <> pg_my_temp_schema());
  -- A schema the login could create is where a planted object waits for a session without a pinned search_path.
  IF has_database_privilege('${login}', current_database(), 'CREATE') THEN
    missing := array_append(missing, 'database-create:${login}');
  END IF;
  missing := missing || ARRAY(
    SELECT 'table-privilege:${login}:' || c.oid::regclass::text || ':' || p.privilege
    FROM pg_class c CROSS JOIN unnest(${textArray(['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'])}) AS p(privilege)
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND has_table_privilege('${login}', c.oid, p.privilege)
      AND c.relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname = ANY (${textArray(['public', jobsSchema])})));
  missing := missing || ARRAY(
    SELECT 'definer-execute:${login}:' || p.oid::regprocedure::text FROM pg_proc p
    -- A trigger function runs only as its trigger.
    WHERE p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
      AND has_function_privilege('${login}', p.oid, 'EXECUTE')
      AND NOT (p.pronamespace = 'public'::regnamespace AND p.proname = ANY (${textArray(definers)})));
${definerCheck(definers)}`;
}

/**
 * The DML `login` holds on every table in `public`, a partition included, against its per-table map, in both
 * directions; findings start with `finding`.
 * @param grants - The name of the plpgsql variable that holds the map as jsonb.
 */
function grantCheck(login: string, grants: string, finding: string): string {
  return `  missing := missing || ARRAY(
    SELECT CASE WHEN g.expected THEN '${finding}:' ELSE '${finding}-excess:' END || g.tbl || ':' || g.priv
    FROM (
      SELECT c.relname::text, p.priv, has_table_privilege('${login}', c.oid, p.priv), COALESCE((${grants} -> c.relname::text) ? p.priv, false)
      FROM pg_class c CROSS JOIN unnest(${textArray(PRIVILEGES)}) AS p(priv)
      WHERE c.${inPublic} AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ) AS g(tbl, priv, held, expected)
    WHERE g.held <> g.expected);
  missing := missing || ARRAY(
    SELECT '${finding}-table:' || e.tbl FROM jsonb_object_keys(${grants}) AS e(tbl) WHERE to_regclass('public.' || e.tbl) IS NULL);`;
}

/** Whether `role` has its own setting in this database that resolves names in public first and its temporary tables last. */
const searchPathSetting = (role: string): string => `  IF NOT EXISTS (
    SELECT 1 FROM pg_db_role_setting
    WHERE setrole = '${role}'::regrole AND 'search_path=public, pg_temp' = ANY (setconfig)
      AND setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
  ) THEN missing := array_append(missing, 'role-setting:${role}:search_path'); END IF;`;

/**
 * Builds the final assertions for the combined side-effect migration, causing any missing
 * end state to roll back the transaction. Assertions share producer preconditions and
 * derive expected state from the same TypeScript sources: table classification from
 * `10-rls`, the policy name from `rls-helpers`, triggers from `immutability-triggers` and `membership-rules`.
 * Each check is one query over arrays of expected objects that appends what the catalog lacks.
 * Every release runs the same SQL again after the job store install (`migrate-database.ts`).
 */
export function verifyBlock(): SideEffectBlock {
  const { rlsTables, runtimeGrants, relayGrants, relayLockedTables, definerFedTables, tenantTablesOutsideRls, tablesWithoutTenant } =
    classifyRlsTables();
  const organizationsTable = getTableName(entityTables.organization);
  const channelTables = appConfig.channelEntityTypes.map((type) => getTableName(entityTables[type]));
  const productTablesWhere = (shareable: boolean) =>
    appConfig.productEntityTypes.filter((type) => !!visitorViews[type] === shareable).map((type) => getTableName(entityTables[type]));
  const shareColumnNames = textArray(Object.keys(shareColumns()).map(toColumnName));
  // A key that is no plain identifier throws here: the JSON literals below go in unquoted.
  textArray([...Object.keys(runtimeGrants), ...Object.keys(relayGrants)]);
  const jsonbLiteral = (grants: Record<string, string[]>) => `'${JSON.stringify(grants)}'::jsonb`;
  const ownedTables = [...rlsTables, ...allAdminOnlyWriteTables.map(({ tableName }) => tableName), ...definerFedTables];
  const expectedTriggers = [
    ...allImmutabilityTables.map(({ tableName }) => ({ tableName, triggerName: immutableKeysTriggerName(tableName) })),
    ...allAdminOnlyWriteTables.flatMap(({ tableName }) => [
      { tableName, triggerName: adminOnlyWriteTriggerName(tableName) },
      { tableName, triggerName: adminOnlyTruncateTriggerName(tableName) },
    ]),
    ...membershipRuleTriggers,
    ...deletionQueueTriggers,
    ...boundHostTriggers.flatMap(({ tableName, triggers }) => triggers.map(({ triggerName }) => ({ tableName, triggerName }))),
  ];
  const functionNames = [
    ...new Set([...allImmutabilityTables, ...allAdminOnlyWriteTables].map((t) => t.functionName)),
    ...membershipRuleTriggers.map((t) => t.functionName),
    ...deletionQueueTriggers.map((t) => t.functionName),
    ...boundHostTriggers.map((t) => t.functionName),
    'apply_count_deltas',
    'fold_search',
  ];
  // The tracked tables and the bulk marker table.
  const publicationTableCount = [...Object.values(entityTables), ...Object.values(resourceTables)].length + 1;
  // Draft-lifecycle product tables carry a publication row filter (the draft boundary).
  const rowFilteredCount = Object.entries(entityTables).filter(([entityType, table]) => publicationRowFilter(entityType, table)).length;

  const persistence = [...unloggedTables.map((table) => ({ table, kind: 'u' })), ...loggedAgainTables.map((table) => ({ table, kind: 'p' }))];
  const partitionedTables = textArray(partitionConfigs.map(({ name }) => name));

  const migrationSql = `-- Side-effect verification
-- Asserts the end state of every previous block. A failed assertion aborts (and rolls
-- back) the whole migration instead of shipping a silently degraded database.

DO $$
DECLARE
  missing text[] := '{}';
  runtime_grants jsonb := ${jsonbLiteral(runtimeGrants)};
  relay_grants jsonb := ${jsonbLiteral(relayGrants)};
BEGIN
  -- Roles are a hard precondition: without them the RLS, trigger and grant blocks could not
  -- have run, and a database that skipped them must never pass verification.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'runtime_role')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'yjs_role')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'admin_role') THEN
    RAISE EXCEPTION 'verify: runtime_role, yjs_role and admin_role must exist before migrations run (create-db-roles, or provider-managed users)';
  END IF;

  -- The runtime role and the relay's login hold no attribute, membership or object that their grants cannot take back,
  -- and no privilege beyond them: a widening by an app or the provider fails the release by name.
${loginRefusals('runtime_role', runtimeDefinerFunctions)}
${loginRefusals('yjs_role', [])}

  -- Definer-fed tables take rows from their definer triggers alone, and the runtime role writes none of them, whatever an
  -- app's grant map gives it.
${definerCheck(definerTriggerFunctions)}
  missing := missing || ARRAY(
    SELECT 'definer-fed-write:' || e.tbl || ':' || p.priv
    FROM unnest(${textArray(definerFedTables)}) AS e(tbl) CROSS JOIN unnest(${textArray(['INSERT', 'UPDATE'])}) AS p(priv)
    WHERE has_table_privilege('runtime_role', to_regclass('public.' || e.tbl), p.priv));

  -- TEMP reaches every login through PUBLIC, which only the database's owner takes back: the relay holds none of its
  -- own, and its pinned search_path keeps a temporary table from shadowing one in public.
  IF has_database_privilege('yjs_role', current_database(), 'TEMP') AND NOT has_database_privilege('public', current_database(), 'TEMP') THEN
    missing := array_append(missing, 'database-temp:yjs_role');
  END IF;

  -- Name resolution: owner and relay sessions search public, then their temporary tables. A schema named after a login
  -- is where a planted object waits for a session without that setting.
  missing := missing || ARRAY(
    SELECT 'schema-named-after-login:' || n.nspname FROM pg_namespace n JOIN pg_roles r ON r.rolname = n.nspname WHERE r.rolcanlogin);
${searchPathSetting('admin_role')}
${searchPathSetting('yjs_role')}

  -- Functions (created unconditionally by their blocks)
  missing := missing || ARRAY(
    SELECT 'function:' || e.fn FROM unnest(${textArray(functionNames)}) AS e(fn)
    WHERE NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = e.fn));

  -- Immutability, write-guard and membership rule triggers
  missing := missing || ARRAY(
    SELECT 'trigger:' || e.tg
    FROM unnest(${textArray(expectedTriggers.map((t) => t.tableName))}, ${textArray(expectedTriggers.map((t) => t.triggerName))}) AS e(tbl, tg)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.${inPublic} AND c.relname = e.tbl AND t.tgname = e.tg AND NOT t.tgisinternal));

  -- Ownership and enabled (not forced) RLS: the owner (admin_role) bypasses the policies natively,
  -- the only bypass a managed provider can give the CDC worker and the admin connection.
  missing := missing || ARRAY(
    SELECT 'owner:' || e.tbl FROM unnest(${textArray(ownedTables)}) AS e(tbl)
    WHERE (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE relname = e.tbl AND ${inPublic}) IS DISTINCT FROM 'admin_role');
  missing := missing || ARRAY(
    SELECT 'rls-enabled-not-forced:' || e.tbl FROM unnest(${textArray(rlsTables)}) AS e(tbl)
    WHERE NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = e.tbl AND ${inPublic} AND relrowsecurity AND NOT relforcerowsecurity));

  -- Tenant policy (${rlsTables.length} tables): each RLS table holds exactly one policy, for every command, permissive,
  -- on PUBLIC, with the tenant match as its expression. It has no check of its own, so a written row is checked
  -- against that expression; a second policy fails the count.
  missing := missing || ARRAY(
    SELECT 'policy:' || e.name
    FROM unnest(${textArray(rlsTables)}, ${textArray(rlsTables.map(tenantPolicyName))}) AS e(tbl, name)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      WHERE c.relname = e.tbl AND c.${inPublic} AND p.polname = e.name AND p.polcmd::text = '*'
        AND p.polpermissive AND p.polroles = '{0}'::oid[] AND p.polwithcheck IS NULL
        AND pg_get_expr(p.polqual, p.polrelid) LIKE '%app.tenant_id%'
        AND pg_get_expr(p.polqual, p.polrelid) LIKE '%tenant_id)::text = ( SELECT current_setting(''app.tenant_id''%'));
  missing := missing || ARRAY(
    SELECT 'policy-count:' || e.tbl FROM unnest(${textArray(rlsTables)}) AS e(tbl)
    WHERE (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = e.tbl AND c.${inPublic}) <> 1);

  -- Every table with a tenant_id (a partition goes with its parent) is under the tenant policy or exempt by name
  missing := missing || ARRAY(
    SELECT 'tenant-table-unclassified:' || c.relname
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.${inPublic} AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND c.relname::text <> ALL (${textArray([...rlsTables, ...tenantTablesOutsideRls])}));

  -- Every table without a tenant_id that has an organization_id or a foreign key to a table with a tenant_id is exempt by name
  missing := missing || ARRAY(
    SELECT 'tenant-column-missing:' || c.relname FROM pg_class c
    WHERE c.${inPublic} AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      AND (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped)
        OR EXISTS (
          SELECT 1 FROM pg_constraint con JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attname = 'tenant_id' AND NOT a.attisdropped
          WHERE con.conrelid = c.oid AND con.contype = 'f'))
      AND c.relname::text <> ALL (${textArray(tablesWithoutTenant)}));

  -- A tenant holds one organization, for good: tenant isolation keeps organizations apart only through it.
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indrelid = to_regclass('public.${organizationsTable}') AND i.indisunique AND i.indpred IS NULL AND i.indnkeyatts = 1
      AND a.attname = 'tenant_id'
  ) THEN missing := array_append(missing, 'unique-tenant:${organizationsTable}'); END IF;

  -- Every channel table keys its slug inside the tenant (channelSlugConstraints). A unique key on slug alone would let a
  -- create or a slug check in one tenant tell another tenant's channel names.
  missing := missing || ARRAY(
    SELECT 'unique-tenant-slug:' || e.tbl FROM unnest(${textArray(channelTables)}) AS e(tbl)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_index i
      JOIN pg_attribute t ON t.attrelid = i.indrelid AND t.attname = 'tenant_id'
      JOIN pg_attribute s ON s.attrelid = i.indrelid AND s.attname = 'slug'
      WHERE i.indrelid = to_regclass('public.' || e.tbl) AND i.indisunique AND i.indpred IS NULL AND i.indnkeyatts = 2
        AND ARRAY[i.indkey[0], i.indkey[1]] @> ARRAY[t.attnum, s.attnum]));
  missing := missing || ARRAY(
    SELECT 'unique-slug:' || e.tbl FROM unnest(${textArray(channelTables)}) AS e(tbl)
    WHERE EXISTS (
      SELECT 1 FROM pg_index i JOIN pg_attribute s ON s.attrelid = i.indrelid AND s.attname = 'slug'
      WHERE i.indrelid = to_regclass('public.' || e.tbl) AND i.indisunique AND i.indnkeyatts = 1 AND i.indkey[0] = s.attnum));

  -- A product type with a visitor view carries the share columns, with the code unique where set and shared held to it
  -- (shareConstraints). A type without one carries none: no route would end or check a share there.
  missing := missing || ARRAY(
    SELECT 'share-column:' || e.tbl || '.' || c.col FROM unnest(${textArray(productTablesWhere(true))}) AS e(tbl)
    CROSS JOIN unnest(${shareColumnNames}) AS c(col)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || e.tbl) AND a.attname = c.col AND NOT a.attisdropped));
  missing := missing || ARRAY(
    SELECT 'share-code-unique:' || e.tbl FROM unnest(${textArray(productTablesWhere(true))}) AS e(tbl)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_index i JOIN pg_attribute s ON s.attrelid = i.indrelid AND s.attname = 'share_code'
      WHERE i.indrelid = to_regclass('public.' || e.tbl) AND i.indisunique AND i.indnkeyatts = 1 AND i.indkey[0] = s.attnum));
  missing := missing || ARRAY(
    SELECT 'share-check:' || e.tbl FROM unnest(${textArray(productTablesWhere(true))}) AS e(tbl)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_constraint con
      WHERE con.conrelid = to_regclass('public.' || e.tbl) AND con.contype = 'c'
        AND pg_get_constraintdef(con.oid) = 'CHECK ((shared = (share_code IS NOT NULL)))'));
  missing := missing || ARRAY(
    SELECT 'share-undeclared:' || e.tbl FROM unnest(${textArray(productTablesWhere(false))}) AS e(tbl)
    WHERE EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = to_regclass('public.' || e.tbl) AND a.attname = ANY (${shareColumnNames}) AND NOT a.attisdropped));

  -- Grants: on every table, a partition included, the runtime role and the relay's login hold exactly the privileges their maps give
${grantCheck('runtime_role', 'runtime_grants', 'grant')}
${grantCheck('yjs_role', 'relay_grants', 'relay-grant')}

  -- Beyond its tables' privileges the relay holds UPDATE on the id of each product row it locks, and nothing on a column
  missing := missing || ARRAY(
    SELECT CASE WHEN g.expected THEN 'relay-column-grant:' ELSE 'relay-column-grant-excess:' END || g.tbl || '.' || g.col || ':' || g.priv
    FROM (
      SELECT c.relname::text, a.attname::text, p.priv, has_column_privilege('yjs_role', c.oid, a.attnum, p.priv),
        p.priv = 'UPDATE' AND a.attname = 'id' AND c.relname::text = ANY (${textArray(relayLockedTables)})
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      -- The privileges a column takes; one on the whole table is the check above's.
      CROSS JOIN unnest('{SELECT,INSERT,UPDATE,REFERENCES}'::text[]) AS p(priv)
      WHERE c.${inPublic} AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT has_table_privilege('yjs_role', c.oid, p.priv)
    ) AS g(tbl, col, priv, held, expected)
    WHERE g.held <> g.expected);

  -- Functions in public the runtime role executes: the listed ones and no other (a trigger function needs no EXECUTE)
  missing := missing || ARRAY(
    SELECT CASE WHEN g.expected THEN 'function-execute:' ELSE 'function-execute-excess:' END || g.fn
    FROM (
      SELECT p.oid::regprocedure::text, has_function_privilege('runtime_role', p.oid, 'EXECUTE'), p.proname = ANY (${textArray(runtimeFunctions)})
      FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
    ) AS g(fn, held, expected)
    WHERE g.held <> g.expected);
  missing := missing || ARRAY(
    SELECT 'function:' || e.fn FROM unnest(${textArray(runtimeFunctions)}) AS e(fn)
    WHERE NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = e.fn));
  missing := missing || ARRAY(
    SELECT 'relay-function-execute-excess:' || p.oid::regprocedure::text FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
      AND has_function_privilege('yjs_role', p.oid, 'EXECUTE'));

  -- UNLOGGED, and tables logged again
  missing := missing || ARRAY(
    SELECT CASE e.kind WHEN 'u' THEN 'unlogged:' ELSE 'logged:' END || e.tbl
    FROM unnest(${textArray(persistence.map((p) => p.table))}, ${textArray(persistence.map((p) => p.kind))}) AS e(tbl, kind)
    WHERE (SELECT relpersistence::text FROM pg_class WHERE relname = e.tbl AND ${inPublic}) IS DISTINCT FROM e.kind);

  -- Partitioning and its maintenance procedure (and nothing partitioned beyond the configs)
  missing := missing || ARRAY(
    SELECT 'partitioned:' || e.tbl FROM unnest(${partitionedTables}) AS e(tbl)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_partitioned_table pt JOIN pg_class c ON c.oid = pt.partrelid WHERE c.relname = e.tbl AND c.${inPublic}));
  IF EXISTS (
    SELECT 1 FROM pg_partitioned_table pt JOIN pg_class c ON c.oid = pt.partrelid
    WHERE c.${inPublic} AND c.relname::text <> ALL (${partitionedTables})
  ) THEN missing := array_append(missing, 'unexpected-partitioned-table'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = '${retentionProcedure}' AND pronamespace = 'public'::regnamespace) THEN
    missing := array_append(missing, 'procedure:${retentionProcedure}'); END IF;

  -- CDC publication (${publicationTableCount} tables)
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = '${cdcPublicationName}') THEN
    missing := array_append(missing, 'publication:${cdcPublicationName}');
  ELSIF (SELECT count(DISTINCT tablename) FROM pg_publication_tables WHERE pubname = '${cdcPublicationName}') <> ${publicationTableCount} THEN
    missing := array_append(missing, 'publication-tables:${cdcPublicationName}');
  ELSIF (SELECT count(*) FROM pg_publication_tables WHERE pubname = '${cdcPublicationName}' AND rowfilter IS NOT NULL) <> ${rowFilteredCount} THEN
    missing := array_append(missing, 'publication-rowfilters:${cdcPublicationName}');
  END IF;

  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'DB side-effect verification failed, missing: %', array_to_string(missing, ', ');
  END IF;

  RAISE NOTICE 'Side-effect verification passed.';
END $$;
`;

  return {
    tag: 'verify_side_effects',
    title: 'Verify, assert end state of all side-effect blocks',
    sql: migrationSql,
    notes: [
      `asserts: ${expectedTriggers.length} triggers, ${functionNames.length} functions, ${partitionConfigs.length} partitioned tables, ${ownedTables.length} owners, ${rlsTables.length} RLS tables (enabled, not forced), one tenant policy each, ${tenantTablesOutsideRls.length} tenant tables exempt by name, ${tablesWithoutTenant.length} tables without a tenant_id exempt by name, one organization per tenant, a slug key per tenant and none across tenants on ${channelTables.length} channel tables, the share columns, key and check on ${productTablesWhere(true).length} shareable product tables and none on ${productTablesWhere(false).length} others, ${Object.keys(runtimeGrants).length} tables in the runtime grant map and none beyond it, ${Object.keys(relayGrants).length} in the relay's and none beyond it, ${relayLockedTables.length} relay row locks, ${runtimeFunctions.length} runtime functions, ${unloggedTables.length} unlogged, ${loggedAgainTables.length} logged again, 1 publication, runtime_role and yjs_role without an attribute, membership, owned object, database or schema CREATE, non-DML table privilege or callable definer function beyond ${runtimeDefinerFunctions.length} listed, ${definerTriggerFunctions.length} definer trigger functions and no runtime write on ${definerFedTables.length} definer-fed tables, yjs_role without TEMP beyond PUBLIC's or EXECUTE in public, no schema named after a login, admin_role's and yjs_role's search_path`,
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Verify',
  // The grants come first, as at every release: they follow every table and function the blocks before create.
  produce: async () => {
    const block = verifyBlock();
    return {
      ...block,
      title: 'Grants, then verify the end state of all side-effect blocks',
      sql: `${runtimeGrantsSql()}--> statement-breakpoint\n${block.sql}`,
    };
  },
};
