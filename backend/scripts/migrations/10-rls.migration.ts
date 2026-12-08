import { getTableName } from 'drizzle-orm';
import { appConfig } from 'shared';
import { allAdminOnlyWriteTables } from '#/db/immutability-triggers';
import { appRlsTables, appRuntimeGrants, appTablesWithoutTenant, appTenantTablesOutsideRls } from '#/db/product-tables.app';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { entityTables, type RuntimePrivilege } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/**
 * Classify tables for RLS setup (ownership, enabled RLS, grants).
 * Policies are defined in Drizzle schema files using pgPolicy() - not generated here.
 * Exported so the verify block (99-verify) asserts against the exact same lists.
 */
export function classifyRlsTables(): {
  rlsTables: string[];
  runtimeGrants: Record<string, RuntimePrivilege[]>;
  relayGrants: Record<string, RuntimePrivilege[]>;
  relayLockedTables: string[];
  definerFedTables: string[];
  tenantTablesOutsideRls: string[];
  tablesWithoutTenant: string[];
} {
  const entityTableNames = Object.entries(entityTables)
    .filter(([entityType]) => entityType !== 'user')
    .map(([, table]) => getTableName(table));

  // Channel entity and membership tables use application-layer guards for access control.
  const channelTableNames = appConfig.channelEntityTypes.map((entityType) => {
    const table = entityTables[entityType as keyof typeof entityTables];
    if (!table) throw new Error(`No table found for channel entity type: ${entityType}`);
    return getTableName(table);
  });
  const membershipTableNames = [getTableName(membershipsTable), getTableName(invitationsTable)];

  // Product entity tables, the Yjs session and update-log tables, and the app's tenant tables use RLS.
  const additionalRlsTables = [getTableName(yjsDocumentsTable), getTableName(yjsUpdatesTable), ...appRlsTables];
  const rlsTables = [...entityTableNames.filter((t) => !channelTableNames.includes(t)), ...additionalRlsTables];

  // Owned by `admin_role` and written only by its definer trigger functions: a request fires them and writes no row of its own.
  const definerFedTables = ['deleted_storage', 'product_numbering'];

  const crud: RuntimePrivilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
  const read: RuntimePrivilege[] = ['SELECT'];
  // What runtime code does on each table; a table no entry names gets no privilege, and the app's map wins.
  const runtimeGrants: Record<string, RuntimePrivilege[]> = {
    ...Object.fromEntries([...rlsTables, ...channelTableNames, ...membershipTableNames].map((t) => [t, crud])),
    // A tenant and its organization go only through `remove_due_tenant`, which runs as their owner.
    [getTableName(entityTables.organization)]: ['SELECT', 'INSERT', 'UPDATE'],
    tenants: ['SELECT', 'INSERT', 'UPDATE'],
    actors: crud,
    service_accounts: crud,
    api_keys: crud,
    oauth_clients: crud,
    lti_installations: crud,
    lti_resource_links: crud,
    lti_contexts: crud,
    lti_context_memberships: crud,
    signing_keys: crud,
    oidc_payloads: crud,
    users: crud,
    sessions: crud,
    devices: crud,
    tokens: crud,
    passkeys: crud,
    passkey_challenges: crud,
    identities: crud,
    totps: crud,
    requests: crud,
    emails: crud,
    rate_limits: crud,
    notification_preferences: crud,
    push_subscriptions: crud,
    active_days: crud,
    connections: crud,
    // The API inserts seen marks, view counts and notifications; CDC, seeds and retention write the rest as the owner.
    channel_counters: read,
    product_counters: ['SELECT', 'INSERT', 'UPDATE'],
    seen_by: ['SELECT', 'INSERT'],
    notifications: ['SELECT', 'INSERT', 'UPDATE'],
    // Definer-fed: the hourly purge reads the deletion queue and clears what it handled.
    deleted_storage: ['SELECT', 'DELETE'],
    product_numbering: [],
    // The CDC worker owns the sync state and its incident log; the API only reads them.
    system_roles: read,
    sync_state: read,
    sync_incidents: read,
    // History only CDC writes and no runtime code reads, and the markers only a migration writes.
    activities: [],
    sync_bulk_markers: [],
    ...appRuntimeGrants,
  };

  // What the Yjs relay does on each table as `yjs_role`: it authorizes an editor from the memberships, the product row
  // and the archive flag of its home channel below the organization, lists the tenants for its sweep, keeps the
  // documents and their logs, and counts connections in the rate limit store. A table no entry names gets no privilege.
  const organizationTableName = getTableName(entityTables.organization);
  const productTableNames = appConfig.productEntityTypes.map((entityType) => getTableName(entityTables[entityType as keyof typeof entityTables]));
  const relayGrants: Record<string, RuntimePrivilege[]> = {
    ...Object.fromEntries([...channelTableNames.filter((t) => t !== organizationTableName), ...productTableNames].map((t) => [t, read])),
    [getTableName(membershipsTable)]: read,
    tenants: read,
    [getTableName(yjsDocumentsTable)]: crud,
    [getTableName(yjsUpdatesTable)]: ['SELECT', 'INSERT', 'DELETE'],
    rate_limits: crud,
  };
  // A seed reads its product row FOR SHARE, which needs UPDATE on one column: `id`, which the immutable-keys trigger refuses to change.
  const relayLockedTables = productTableNames;

  // Tables with a tenant_id and no tenant policy, each with the reason it stays out; the verify block refuses any other.
  const tenantTablesOutsideRls: Record<string, string> = {
    ...Object.fromEntries(channelTableNames.map((t) => [t, "a user's menu reads their channels across tenants"])),
    [getTableName(membershipsTable)]: "a user's menu and stream read their memberships across tenants",
    [getTableName(invitationsTable)]: "a user's inbox reads their invitations across tenants",
    notifications: "a user's inbox reads their notifications across tenants",
    lti_contexts: 'goes with its channel, which has no tenant policy',
    lti_resource_links: 'goes with its channel, which has no tenant policy',
    tokens: 'read before a tenant is known: redeeming a handoff token finds the tenant it acts for',
    identities: "read before a tenant is known: an LTI launch finds its account through the identity of the platform's tenant",
    connections: 'read before a tenant is known: an SSO or LTI endpoint finds the tenant through its connection',
    service_accounts: 'read before a tenant is known: a machine guard finds the tenant through the account',
    api_keys: 'read before a tenant is known: the API key guard finds the tenant through the key',
    oauth_clients: 'read before a tenant is known: an OAuth endpoint finds the tenant through its client',
    activities: 'written only by the CDC worker, never by a request',
    ...Object.fromEntries(definerFedTables.map((t) => [t, 'written only by a definer trigger, never by a request'])),
    ...appTenantTablesOutsideRls,
  };

  // Tables without a tenant_id that name an organization or key to a tenant table, each with its reason; the verify block
  // refuses any other. A table that holds a tenant's rows carries a tenant_id.
  const tablesWithoutTenant: Record<string, string> = {
    active_days: "a user's own: the pair outlives a membership and goes with the user row as much as with the organization",
    sessions: "a user's sign-in spans tenants; its connection names the trust it came through",
    lti_installations: "extends its service account, one tenant's row, and is read only through it",
    lti_context_memberships: "extends its LTI context and membership, one tenant's rows, and is read only through them",
    ...appTablesWithoutTenant,
  };

  return {
    rlsTables,
    runtimeGrants,
    relayGrants,
    relayLockedTables,
    definerFedTables,
    tenantTablesOutsideRls: Object.keys(tenantTablesOutsideRls),
    tablesWithoutTenant: Object.keys(tablesWithoutTenant),
  };
}

/**
 * Functions in public the runtime role executes, each with its reason; every release takes EXECUTE on any other from
 * PUBLIC and the runtime role. A trigger fires its function without EXECUTE, but a function that one calls is checked
 * against the writer. A `definer` runs as `admin_role` with `search_path` pinned, which the verify asserts, and checks
 * its own input; the verify refuses EXECUTE on any other definer function.
 */
export const runtimeFunctions = [
  // Search filters (`searchFilter`).
  { name: 'fold_search', definer: false },
  // The due-tenant sweep (`deleteDueTenant`): removes a tenant only when it is due, read again under the row lock; the
  // runtime role holds no DELETE on tenants.
  { name: 'remove_due_tenant', definer: true },
  // A share's short link names no tenant, and the runtime role reads product tables only inside one: it answers tenant,
  // type and id for an exact code, and the read under that tenant decides.
  { name: 'find_shared_row', definer: true },
];

/** `GRANT` statements of a per-table map; a table whose entry is empty gets none. */
const grantStatements = (grants: Record<string, RuntimePrivilege[]>, login: string): string =>
  Object.entries(grants)
    .filter(([, privileges]) => privileges.length > 0)
    .map(([table, privileges]) => `  GRANT ${privileges.join(', ')} ON ${table} TO ${login};`)
    .join('\n');

/**
 * Grants the runtime role, the relay's `yjs_role` and `admin_role` their table privileges in `public` from none, the
 * runtime role {@link runtimeFunctions} alone, and gives `admin_role` and `yjs_role` their `search_path` in this
 * database. The side effect runs it after every block that creates a table or function, and so does every release
 * (`migrate-database.ts`): a grant made outside the migrations, such as a provider's privilege on every table, ends at
 * the next release, and a restore that dropped a setting gets it back.
 */
export function runtimeGrantsSql(): string {
  const { runtimeGrants, relayGrants, relayLockedTables } = classifyRlsTables();
  return `DO $$
BEGIN
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM runtime_role, yjs_role;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM runtime_role, yjs_role;
${grantStatements(runtimeGrants, 'runtime_role')}
${grantStatements(relayGrants, 'yjs_role')}
${relayLockedTables.map((table) => `  GRANT UPDATE (id) ON ${table} TO yjs_role;`).join('\n')}

  REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC, runtime_role, yjs_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE admin_role REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
  GRANT EXECUTE ON ROUTINE ${runtimeFunctions.map(({ name }) => `public.${name}`).join(', ')} TO runtime_role;

  -- Grants: admin_role (full access; also used by the CDC worker)
  GRANT ALL ON ALL TABLES IN SCHEMA public TO admin_role;
  GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO admin_role;
  GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO admin_role;

  -- Every owner session, a pool outside createPgConnection and an operator's psql included, resolves names in public
  -- first and its temporary tables last. A role may set its own defaults, and one row per database lets the
  -- databases of one server migrate at once.
  EXECUTE format('ALTER ROLE admin_role IN DATABASE %I SET search_path = public, pg_temp', current_database());
  -- The relay's log listener connects outside its pool.
  EXECUTE format('ALTER ROLE yjs_role IN DATABASE %I SET search_path = public, pg_temp', current_database());
END $$;
`;
}

async function run(): Promise<SideEffectBlock> {
  const { rlsTables } = classifyRlsTables();

  // Migration SQL

  const migrationSql = `-- RLS (Row-Level Security) Setup
-- Configures table ownership and enabled (not forced) RLS; the grants run in the verify block, after every table.
-- Policies are defined in Drizzle schema files using pgPolicy().
-- admin_role owns every RLS table and RLS is never forced, so the owner bypasses the policies
-- natively (migrations, seeds, maintenance, CDC seq stamping) without the BYPASSRLS attribute,
-- which managed providers such as Scaleway do not grant. runtime_role stays RLS-subject.
-- RLS enforces tenant-level isolation only; org-level isolation is application-layer (orgGuard).
-- Requires runtime_role, yjs_role and admin_role: a database migrated without them would run with no
-- ownership, no RLS and no grants, so their absence aborts the migration.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'runtime_role')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'yjs_role')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'admin_role') THEN
    RAISE EXCEPTION 'RLS setup: runtime_role, yjs_role and admin_role must exist before migrations run (create-db-roles, or provider-managed users)';
  END IF;

  BEGIN
    -- Table ownership and enabled (not forced) RLS
${rlsTables.map((t) => `    ALTER TABLE ${t} OWNER TO admin_role;`).join('\n')}
    -- The admin-only write guard admits the owner of these.
${allAdminOnlyWriteTables.map(({ tableName }) => `    ALTER TABLE ${tableName} OWNER TO admin_role;`).join('\n')}

${rlsTables.map((t) => `    ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;\n    ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY;`).join('\n')}

    RAISE NOTICE 'RLS setup complete.';
  EXCEPTION WHEN OTHERS THEN
    -- Fail LOUDLY: swallowing this rolled back ownership and RLS in one silent NOTICE: the app
    -- then boots without enforced RLS.
    RAISE EXCEPTION 'RLS setup failed: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
  END;
END $$;
`;

  return {
    tag: 'rls_setup',
    title: 'RLS, ownership, enabled RLS',
    sql: migrationSql,
    notes: [`RLS tables: ${rlsTables.join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'RLS',
  produce: run,
};
