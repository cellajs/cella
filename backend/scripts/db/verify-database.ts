// review:unreviewed

import { getTableName, type SQL, sql } from 'drizzle-orm';
import { appConfig, toColumnName, visitorViews } from 'shared';
import type { DbOrTx } from '#/db/db';
import {
  adminOnlyTruncateTriggerName,
  adminOnlyWriteTriggerName,
  allAdminOnlyWriteTables,
  allImmutabilityTables,
  immutableKeysTriggerName,
} from '#/db/immutability-triggers';
import { membershipRuleTriggers } from '#/db/membership-rules';
import { appUnloggedTables } from '#/db/product-tables.app';
import { tenantPolicyName } from '#/db/rls-helpers';
import { publicationRowFilter } from '#/db/utils/publication-filter';
import { shareColumns } from '#/db/utils/share-columns';
import { jobsSchema } from '#/lib/pg-boss';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { entityTables, type RuntimePrivilege, resourceTables } from '#/tables';
import { cdcPublicationName } from '../../../cdc/src/constants';
import { boundHostTriggers } from '../migrations/10-bound-hosts.migration';
import { deletionQueueTriggers } from '../migrations/10-deletion-queue.migration';
import { assignNumberFunctionName } from '../migrations/20-product-numbering.migration';
import { classifyRlsTables, runtimeFunctions } from './runtime-privileges';

type TableClasses = ReturnType<typeof classifyRlsTables>;

const dmlPrivileges: RuntimePrivilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

/** The `search_path` setting of every definer function and owner session, as the catalog stores it. */
const pinnedSearchPath = 'search_path=public, pg_temp';

const runtimeDefinerFunctions = runtimeFunctions.filter(({ definer }) => definer).map(({ name }) => name);

/**
 * Definer trigger functions, each filling a `definerFedTables` table `runtime_role` may not write.
 * A trigger fires its function without EXECUTE, and PostgreSQL calls a trigger function only as a trigger.
 */
const definerTriggerFunctions = [
  // Queues what a deleted entity row stored outside it: the hourly purge deletes the files a queued row names.
  ...deletionQueueTriggers.map(({ functionName }) => functionName),
  // Hands out the next number of a row's home channel: a counter set by hand would repeat or skip numbers.
  assignNumberFunctionName,
];

/** The entity and resource tables, whose changes CDC streams. */
const cdcCapturedTables = [...Object.values(entityTables), ...Object.values(resourceTables)].map((table) => getTableName(table));

/** Regenerable tables, which skip the WAL. */
const unloggedTables = ['rate_limits', ...appUnloggedTables];

/** The statement that sets a table right, per kind of finding that has one: `fixableFindings` runs it on the tables that differ. */
const relationFixes: Record<string, (table: string) => string> = {
  // As the owner, admin_role passes the policies of a table whose RLS is enabled, not forced, and the admin-only write guard.
  owner: (table) => `ALTER TABLE public.${table} OWNER TO admin_role`,
  unlogged: (table) => `ALTER TABLE public.${table} SET UNLOGGED`,
  'replica-identity': (table) => `ALTER TABLE public.${table} REPLICA IDENTITY FULL`,
};

/** The statements that set right the findings a release repairs itself: owner, persistence and replica identity of a table. */
export const relationFixSql = (findings: readonly string[]): string[] =>
  findings.flatMap((finding) => {
    const [kind, table] = finding.split(':');
    return relationFixes[kind] ? [relationFixes[kind](table)] : [];
  });

/** A JS array as one `text[]` parameter. */
const textArray = (items: readonly string[]) => sql`${sql.param(items)}::text[]`;

/** The `name` column of each row. */
async function namesOf(db: DbOrTx, query: SQL): Promise<string[]> {
  return (await db.execute<{ name: string }>(query, 'objects')).map(({ name }) => name);
}

/** The `held` column of the one row. */
async function holds(db: DbOrTx, query: SQL): Promise<boolean> {
  const [row] = await db.execute<{ held: boolean }>(query, 'objects');
  return row.held;
}

const missingFrom = (expected: readonly string[], present: readonly string[]) => expected.filter((item) => !present.includes(item));

/**
 * Reads the catalog against the end state the side-effect blocks, the job store install and the release's GRANT statements leave.
 * @returns One finding per broken rule, as `<rule>:<object>`; empty when every rule holds.
 */
export async function verifyDatabase(db: DbOrTx): Promise<string[]> {
  const tables = classifyRlsTables();
  const groups = await Promise.all([
    // `runtime_role` and the relay's login hold no attribute, membership or object that a release cannot take back,
    // and no privilege beyond them: a widening by an app or the provider fails the release by name.
    loginFindings(db, 'runtime_role', runtimeDefinerFunctions),
    loginFindings(db, 'yjs_role', []),
    privilegeFindings(db, tables),
    relationFindings(db, tables),
    tenantFindings(db, tables),
    shareFindings(db),
    objectFindings(db),
    publicationFindings(db),
  ]);
  return groups.flat();
}

/**
 * A service's login holds no attribute, membership or owned object a release cannot take back, no CREATE on the
 * database or a schema, no non-DML table privilege in `public` or the job store, and no EXECUTE on a definer function
 * beyond `definers`.
 */
async function loginFindings(db: DbOrTx, login: string, definers: readonly string[]): Promise<string[]> {
  const attributes = await namesOf(
    db,
    sql`SELECT a.name FROM pg_roles r CROSS JOIN LATERAL (VALUES ('superuser', r.rolsuper), ('bypassrls', r.rolbypassrls),
      ('createrole', r.rolcreaterole), ('createdb', r.rolcreatedb), ('replication', r.rolreplication)) AS a(name, held)
    WHERE r.rolname = ${login} AND a.held`,
  );
  const memberships = await namesOf(db, sql`SELECT roleid::regrole::text AS name FROM pg_auth_members WHERE member = ${login}::regrole`);
  const owned = await namesOf(
    db,
    sql`SELECT oid::regclass::text AS name FROM pg_class WHERE relowner = ${login}::regrole
    UNION ALL SELECT oid::regprocedure::text FROM pg_proc WHERE proowner = ${login}::regrole
    UNION ALL SELECT oid::regtype::text FROM pg_type WHERE typowner = ${login}::regrole AND typrelid = 0
    UNION ALL SELECT nspname::text FROM pg_namespace WHERE nspowner = ${login}::regrole`,
  );
  // This session's temporary schema answers CREATE for any role with TEMP on the database.
  const creatableSchemas = await namesOf(
    db,
    sql`SELECT nspname::text AS name FROM pg_namespace WHERE has_schema_privilege(${login}, oid, 'CREATE') AND oid <> pg_my_temp_schema()`,
  );
  // A schema the login could create is where a planted object waits for a session without a pinned search_path.
  const createsSchemas = await holds(db, sql`SELECT has_database_privilege(${login}, current_database(), 'CREATE') AS held`);
  const tablePrivileges = await namesOf(
    db,
    sql`SELECT c.oid::regclass::text || ':' || p.privilege AS name
    FROM pg_class c CROSS JOIN unnest(${textArray(['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'])}) AS p(privilege)
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND has_table_privilege(${login}, c.oid, p.privilege)
      AND c.relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname = ANY (${textArray(['public', jobsSchema])}))`,
  );
  // A trigger function runs only as its trigger.
  const callableDefiners = await namesOf(
    db,
    sql`SELECT p.oid::regprocedure::text AS name FROM pg_proc p
    WHERE p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
      AND has_function_privilege(${login}, p.oid, 'EXECUTE')
      AND NOT (p.pronamespace = 'public'::regnamespace AND p.proname = ANY (${textArray(definers)}))`,
  );

  return [
    ...attributes.map((attribute) => `role-attribute:${login}:${attribute}`),
    ...memberships.map((role) => `role-membership:${login}:${role}`),
    ...owned.map((name) => `owned-by-${login}:${name}`),
    ...creatableSchemas.map((schema) => `schema-create:${login}:${schema}`),
    ...(createsSchemas ? [`database-create:${login}`] : []),
    ...tablePrivileges.map((privilege) => `table-privilege:${login}:${privilege}`),
    ...callableDefiners.map((fn) => `definer-execute:${login}:${fn}`),
    ...(await definerFindings(db, definers)),
  ];
}

/** Each of `functions` in public runs as `admin_role` with `search_path` pinned, and PUBLIC may not execute it. */
async function definerFindings(db: DbOrTx, functions: readonly string[]): Promise<string[]> {
  const pinned = await namesOf(
    db,
    sql`SELECT p.proname::text AS name FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (${textArray(functions)}) AND p.prosecdef
      AND p.proowner = 'admin_role'::regrole AND ${pinnedSearchPath} = ANY (p.proconfig)
      AND NOT has_function_privilege('public', p.oid, 'EXECUTE')`,
  );
  return missingFrom(functions, pinned).map((fn) => `definer:${fn}`);
}

/** Privileges beyond the privilege maps: definer-fed writes, relay row locks, function calls and owner name resolution. */
async function privilegeFindings(db: DbOrTx, { definerFedTables, relayLockedTables }: TableClasses): Promise<string[]> {
  // Definer-fed tables take rows from their definer triggers alone, whatever an app's privilege map gives `runtime_role`.
  const definerFedWrites = await namesOf(
    db,
    sql`SELECT c.relname::text || ':' || p.priv AS name FROM pg_class c CROSS JOIN unnest('{INSERT,UPDATE}'::text[]) AS p(priv)
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (${textArray(definerFedTables)})
      AND has_table_privilege('runtime_role', c.oid, p.priv)`,
  );

  // Beyond its tables' privileges the relay holds UPDATE on the id of each product row it locks, and nothing on a column.
  const columnPrivileges = await db.execute<{ relname: string; attname: string; priv: string; held: boolean }>(
    sql`SELECT c.relname::text, a.attname::text, p.priv, has_column_privilege('yjs_role', c.oid, a.attnum, p.priv) AS held
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    CROSS JOIN unnest('{SELECT,INSERT,UPDATE,REFERENCES}'::text[]) AS p(priv)
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT has_table_privilege('yjs_role', c.oid, p.priv)
      AND (has_column_privilege('yjs_role', c.oid, a.attnum, p.priv)
        OR (p.priv = 'UPDATE' AND a.attname = 'id' AND c.relname = ANY (${textArray(relayLockedTables)})))`,
    'objects',
  );
  const lockedColumn = ({ relname, attname, priv }: (typeof columnPrivileges)[number]) =>
    priv === 'UPDATE' && attname === 'id' && relayLockedTables.includes(relname);

  // A function in public `runtime_role` executes is listed; the relay executes none. A trigger function needs no EXECUTE.
  const functions = await db.execute<{ signature: string; proname: string; runtime: boolean; relay: boolean }>(
    sql`SELECT p.oid::regprocedure::text AS signature, p.proname::text,
      has_function_privilege('runtime_role', p.oid, 'EXECUTE') AS runtime, has_function_privilege('yjs_role', p.oid, 'EXECUTE') AS relay
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)`,
    'objects',
  );
  const callable = runtimeFunctions.map(({ name }) => name);

  // Owner sessions search public, then their temporary tables, and every other login's connections pin the same.
  // A schema named after a login is where a planted object waits for a session without that setting.
  const loginSchemas = await namesOf(
    db,
    sql`SELECT n.nspname::text AS name FROM pg_namespace n JOIN pg_roles r ON r.rolname = n.nspname WHERE r.rolcanlogin`,
  );
  const ownerSearchPath = await holds(
    db,
    sql`SELECT EXISTS (
      SELECT 1 FROM pg_db_role_setting
      WHERE setrole = 'admin_role'::regrole AND ${pinnedSearchPath} = ANY (setconfig)
        AND setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
    ) AS held`,
  );

  return [
    ...(await definerFindings(db, definerTriggerFunctions)),
    ...definerFedWrites.map((write) => `definer-fed-write:${write}`),
    ...columnPrivileges
      .filter((column) => column.held !== lockedColumn(column))
      .map((column) => `${column.held ? 'relay-column-grant-excess' : 'relay-column-grant'}:${column.relname}.${column.attname}:${column.priv}`),
    ...functions
      .filter(({ proname, runtime }) => runtime !== callable.includes(proname))
      .map(({ signature, runtime }) => `${runtime ? 'function-execute-excess' : 'function-execute'}:${signature}`),
    ...functions.filter(({ relay }) => relay).map(({ signature }) => `relay-function-execute-excess:${signature}`),
    ...loginSchemas.map((schema) => `schema-named-after-login:${schema}`),
    ...(ownerSearchPath ? [] : ['role-setting:admin_role:search_path']),
  ];
}

interface Relation {
  relname: string;
  relkind: string;
  owner: string;
  /** Row-level security enabled and not forced. */
  rls: boolean;
  relpersistence: string;
  relreplident: string;
  runtime: string[];
  relay: string[];
}

/** Ownership, RLS, the DML privileges, persistence, partitioning and replica identity of the relations in public. */
async function relationFindings(db: DbOrTx, { rlsTables, runtimePrivileges, relayPrivileges, definerFedTables }: TableClasses): Promise<string[]> {
  const relations = await db.execute<Relation>(
    sql`SELECT c.relname::text, c.relkind, pg_get_userbyid(c.relowner)::text AS owner, c.relrowsecurity AND NOT c.relforcerowsecurity AS rls,
      c.relpersistence, c.relreplident,
      ARRAY(SELECT p.privilege FROM unnest(${textArray(dmlPrivileges)}) AS p(privilege)
        WHERE has_table_privilege('runtime_role', c.oid, p.privilege)) AS runtime,
      ARRAY(SELECT p.privilege FROM unnest(${textArray(dmlPrivileges)}) AS p(privilege)
        WHERE has_table_privilege('yjs_role', c.oid, p.privilege)) AS relay
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`,
    'objects',
  );
  const byName = new Map(relations.map((relation) => [relation.relname, relation]));

  /** The DML a login holds on every relation against its map, in both directions, and each map entry names a relation. */
  const privilegeMapFindings = (held: 'runtime' | 'relay', privileges: Record<string, RuntimePrivilege[]>, finding: string) => [
    ...relations.flatMap((relation) =>
      dmlPrivileges
        .filter((privilege) => relation[held].includes(privilege) !== (privileges[relation.relname]?.includes(privilege) ?? false))
        .map((privilege) => `${relation[held].includes(privilege) ? `${finding}-excess` : finding}:${relation.relname}:${privilege}`),
    ),
    ...Object.keys(privileges)
      .filter((table) => !byName.has(table))
      .map((table) => `${finding}-table:${table}`),
  ];

  // The owner (admin_role) bypasses the policies of a table whose RLS is enabled, not forced: the only bypass a managed
  // provider can give CDC and the maintenance connection.
  const ownedTables = [...rlsTables, ...allAdminOnlyWriteTables.map(({ tableName }) => tableName), ...definerFedTables];

  return [
    ...ownedTables.filter((table) => byName.get(table)?.owner !== 'admin_role').map((table) => `owner:${table}`),
    ...rlsTables.filter((table) => !byName.get(table)?.rls).map((table) => `rls-enabled-not-forced:${table}`),
    ...privilegeMapFindings('runtime', runtimePrivileges, 'grant'),
    ...privilegeMapFindings('relay', relayPrivileges, 'relay-grant'),
    ...unloggedTables.filter((table) => byName.get(table)?.relpersistence !== 'u').map((table) => `unlogged:${table}`),
    ...relations.filter(({ relkind }) => relkind === 'p').map(({ relname }) => `partitioned:${relname}`),
    // An update or a delete sends CDC the whole old row.
    ...cdcCapturedTables.filter((table) => byName.get(table)?.relreplident !== 'f').map((table) => `replica-identity:${table}`),
  ];
}

/** Tables of `tables` in public with a unique key on `column` alone, and whether that key covers only some rows. */
function singleColumnKeys(db: DbOrTx, column: string, tables: readonly string[]) {
  return db.execute<{ relname: string; partial: boolean }>(
    sql`SELECT c.relname::text, i.indpred IS NOT NULL AS partial
    FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (${textArray(tables)})
      AND i.indisunique AND i.indnkeyatts = 1 AND a.attname = ${column}`,
    'objects',
  );
}

/** The tenant policy, the tables that carry a tenant_id and the keys that hold one organization and its slugs to a tenant. */
async function tenantFindings(db: DbOrTx, { rlsTables, tenantTablesOutsideRls, tablesWithoutTenant }: TableClasses): Promise<string[]> {
  // Each RLS table holds exactly one policy, for every command, permissive, on PUBLIC, with the tenant match as its
  // expression. Without a check of its own, a written row is checked against that expression.
  const policies = await db.execute<{ relname: string; polname: string; tenant: boolean }>(
    sql`SELECT c.relname::text, p.polname::text,
      p.polcmd = '*' AND p.polpermissive AND p.polroles = '{0}'::oid[] AND p.polwithcheck IS NULL
        AND pg_get_expr(p.polqual, p.polrelid) LIKE ${"%tenant_id)::text = ( SELECT current_setting('app.tenant_id'%"} AS tenant
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = 'public'::regnamespace`,
    'objects',
  );

  // A partition goes with its parent.
  const tables = await db.execute<{ relname: string; tenant: boolean; linked: boolean }>(
    sql`SELECT c.relname::text,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped) AS tenant,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped)
        OR EXISTS (
          SELECT 1 FROM pg_constraint con JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attname = 'tenant_id' AND NOT a.attisdropped
          WHERE con.conrelid = c.oid AND con.contype = 'f') AS linked
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
    'objects',
  );
  const classified = [...rlsTables, ...tenantTablesOutsideRls];

  // A tenant holds one organization, for good: tenant isolation keeps organizations apart only through it.
  const organizationsTable = getTableName(entityTables.organization);
  const tenantKeys = await singleColumnKeys(db, 'tenant_id', [organizationsTable]);

  // Every channel table makes its slug unique inside the tenant (channelSlugConstraints). A unique key on slug alone would let a
  // create or a slug check in one tenant tell another tenant's channel names.
  const channelTables = appConfig.channelEntityTypes.map((type) => getTableName(entityTables[type]));
  const tenantSlugKeys = await namesOf(
    db,
    sql`SELECT c.relname::text AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_attribute t ON t.attrelid = i.indrelid AND t.attname = 'tenant_id'
    JOIN pg_attribute s ON s.attrelid = i.indrelid AND s.attname = 'slug'
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (${textArray(channelTables)})
      AND i.indisunique AND i.indpred IS NULL AND i.indnkeyatts = 2 AND ARRAY[i.indkey[0], i.indkey[1]] @> ARRAY[t.attnum, s.attnum]`,
  );
  const slugKeys = await singleColumnKeys(db, 'slug', channelTables);

  return [
    ...rlsTables
      .filter((table) => !policies.some((policy) => policy.relname === table && policy.polname === tenantPolicyName(table) && policy.tenant))
      .map((table) => `policy:${tenantPolicyName(table)}`),
    ...rlsTables.filter((table) => policies.filter(({ relname }) => relname === table).length !== 1).map((table) => `policy-count:${table}`),
    ...tables.filter(({ relname, tenant }) => tenant && !classified.includes(relname)).map(({ relname }) => `tenant-table-unclassified:${relname}`),
    // A table without a tenant_id that has an organization_id or a foreign key to a table with a tenant_id is exempt by name.
    ...tables
      .filter(({ relname, tenant, linked }) => !tenant && linked && !tablesWithoutTenant.includes(relname))
      .map(({ relname }) => `tenant-column-missing:${relname}`),
    ...(tenantKeys.some(({ partial }) => !partial) ? [] : [`unique-tenant:${organizationsTable}`]),
    ...missingFrom(channelTables, tenantSlugKeys).map((table) => `unique-tenant-slug:${table}`),
    ...[...new Set(slugKeys.map(({ relname }) => relname))].map((table) => `unique-slug:${table}`),
  ];
}

/**
 * A product type with a visitor view carries the share columns, with the code unique where set and shared held to it
 * (shareConstraints). A type without one carries none: no route would end or check a share there.
 */
async function shareFindings(db: DbOrTx): Promise<string[]> {
  const productTablesWhere = (shareable: boolean) =>
    appConfig.productEntityTypes.filter((type) => !!visitorViews[type] === shareable).map((type) => getTableName(entityTables[type]));
  const shareable = productTablesWhere(true);
  const unshareable = productTablesWhere(false);
  const columnNames = Object.keys(shareColumns()).map(toColumnName);

  const columns = await db.execute<{ relname: string; attname: string }>(
    sql`SELECT c.relname::text, a.attname::text FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (${textArray([...shareable, ...unshareable])})
      AND a.attname = ANY (${textArray(columnNames)}) AND NOT a.attisdropped`,
    'objects',
  );
  const codeKeys = await singleColumnKeys(db, 'share_code', shareable);
  const checked = await namesOf(
    db,
    sql`SELECT c.relname::text AS name FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (${textArray(shareable)}) AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) = 'CHECK ((shared = (share_code IS NOT NULL)))'`,
  );

  return [
    ...shareable.flatMap((table) =>
      columnNames
        .filter((column) => !columns.some(({ relname, attname }) => relname === table && attname === column))
        .map((column) => `share-column:${table}.${column}`),
    ),
    ...missingFrom(
      shareable,
      codeKeys.map(({ relname }) => relname),
    ).map((table) => `share-code-unique:${table}`),
    ...missingFrom(shareable, checked).map((table) => `share-check:${table}`),
    ...unshareable.filter((table) => columns.some(({ relname }) => relname === table)).map((table) => `share-undeclared:${table}`),
  ];
}

/** The functions and triggers the side-effect blocks create. */
async function objectFindings(db: DbOrTx): Promise<string[]> {
  const functionNames = [
    ...new Set([...allImmutabilityTables, ...allAdminOnlyWriteTables].map((t) => t.functionName)),
    ...membershipRuleTriggers.map((t) => t.functionName),
    ...deletionQueueTriggers.map((t) => t.functionName),
    ...boundHostTriggers.map((t) => t.functionName),
    'apply_count_deltas',
  ];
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

  const functions = await namesOf(db, sql`SELECT DISTINCT proname::text AS name FROM pg_proc WHERE proname = ANY (${textArray(functionNames)})`);
  const triggers = new Set(
    await namesOf(
      db,
      sql`SELECT c.relname::text || '.' || t.tgname::text AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal`,
    ),
  );

  return [
    ...missingFrom(functionNames, functions).map((fn) => `function:${fn}`),
    ...expectedTriggers
      .filter(({ tableName, triggerName }) => !triggers.has(`${tableName}.${triggerName}`))
      .map(({ triggerName }) => `trigger:${triggerName}`),
  ];
}

/** The CDC publication holds the captured tables and the bulk write table, with a row filter on each draft-lifecycle table. */
async function publicationFindings(db: DbOrTx): Promise<string[]> {
  // No row: no publication. One row without a table: a publication of none.
  const published = await db.execute<{ tablename: string | null; filtered: boolean }>(
    sql`SELECT t.tablename::text, t.rowfilter IS NOT NULL AS filtered
    FROM pg_publication p LEFT JOIN pg_publication_tables t ON t.pubname = p.pubname WHERE p.pubname = ${cdcPublicationName}`,
    'objects',
  );
  if (!published.length) return [`publication:${cdcPublicationName}`];

  const expectedTables = [...cdcCapturedTables, getTableName(syncBulkWritesTable)];
  const expectedFiltered = Object.entries(entityTables)
    .filter(([entityType, table]) => publicationRowFilter(entityType, table))
    .map(([, table]) => getTableName(table));
  const sameSet = (actual: string[], expected: string[]) =>
    new Set(actual).size === new Set(expected).size && missingFrom(expected, actual).length === 0;

  const tables = published.flatMap(({ tablename }) => tablename ?? []);
  if (!sameSet(tables, expectedTables)) return [`publication-tables:${cdcPublicationName}`];
  const filtered = published.flatMap(({ tablename, filtered }) => (filtered && tablename ? [tablename] : []));
  if (!sameSet(filtered, expectedFiltered)) return [`publication-rowfilters:${cdcPublicationName}`];
  return [];
}
