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
    // Filled by triggers that run as the writer; the cleanup job deletes from the queue.
    deleted_storage: crud,
    channel_codes: crud,
    product_numbering: crud,
    product_number_moves: crud,
    // The CDC worker owns the sync state and its incident log; the API only reads them.
    system_roles: read,
    sync_state: read,
    sync_incidents: read,
    // History only CDC writes and no runtime code reads, and the markers only a migration writes.
    activities: [],
    sync_bulk_markers: [],
    ...appRuntimeGrants,
  };

  // Tables with a tenant_id and no tenant policy, grouped by the reason each stays out; the verify block refuses any other.
  const tenantTablesOutsideRls = [
    // A user's reads span tenants (menu, invitations, inbox), and LTI rows go with their channel.
    ...channelTableNames,
    ...membershipTableNames,
    'notifications',
    'lti_contexts',
    'lti_resource_links',
    // Read before a tenant exists: sign-in, a machine guard, an OAuth or LTI endpoint finds the tenant through them.
    'tokens',
    'identities',
    'connections',
    'service_accounts',
    'api_keys',
    'oauth_clients',
    // Written only by a database function or the CDC worker, never by a request.
    'activities',
    'channel_codes',
    'product_numbering',
    'product_number_moves',
    'deleted_storage',
    ...appTenantTablesOutsideRls,
  ];

  // Tables without a tenant_id that name an organization or key to a tenant table, each with its reason; the verify block
  // refuses any other. A table that holds a tenant's rows carries a tenant_id.
  const tablesWithoutTenant = [
    // A user's own: the pair outlives a membership and goes with the user row as much as with the organization.
    'active_days',
    // A user's sign-in spans tenants; its connection names the trust it came through.
    'sessions',
    // Each extends a row of one tenant and is read only through it: its service account, or its context and membership.
    'lti_installations',
    'lti_context_memberships',
    ...appTablesWithoutTenant,
  ];

  return { rlsTables, runtimeGrants, tenantTablesOutsideRls, tablesWithoutTenant };
}

/**
 * Functions in public the runtime role executes, each with its reason; every release takes EXECUTE on any other from
 * PUBLIC and the runtime role. A trigger fires its function without EXECUTE, but a function that one calls is checked
 * against the writer.
 */
export const runtimeFunctions = [
  // Search filters (`searchFilter`).
  'fold_search',
  // The channel-code trigger calls it on an insert into a channel table.
  'next_channel_code',
  // The due-tenant sweep (`deleteDueTenant`): a definer function that reads dueness itself.
  'remove_due_tenant',
];

/**
 * Grants both roles their table privileges in `public` from none, the runtime role {@link runtimeFunctions} alone, and
 * gives `admin_role` its `search_path` in this database. The side effect runs it after every block that creates a
 * table or function, and so does every release (`migrate-database.ts`): a grant made outside the migrations, such as a
 * provider's privilege on every table, ends at the next release, and a restore that dropped the setting gets it back.
 */
export function runtimeGrantsSql(): string {
  const { runtimeGrants } = classifyRlsTables();
  const granted = Object.entries(runtimeGrants).filter(([, privileges]) => privileges.length > 0);
  return `DO $$
BEGIN
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM runtime_role;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM runtime_role;
${granted.map(([table, privileges]) => `  GRANT ${privileges.join(', ')} ON ${table} TO runtime_role;`).join('\n')}

  REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC, runtime_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE admin_role REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
  GRANT EXECUTE ON ROUTINE ${runtimeFunctions.map((name) => `public.${name}`).join(', ')} TO runtime_role;

  -- Grants: admin_role (full access; also used by the CDC worker)
  GRANT ALL ON ALL TABLES IN SCHEMA public TO admin_role;
  GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO admin_role;
  GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO admin_role;

  -- Every owner session, a pool outside createPgConnection and an operator's psql included, resolves names in public
  -- first and its temporary tables last. A role may set its own defaults, and one row per database lets the
  -- databases of one server migrate at once.
  EXECUTE format('ALTER ROLE admin_role IN DATABASE %I SET search_path = public, pg_temp', current_database());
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
-- Requires runtime_role and admin_role: a database migrated without them would run with no
-- ownership, no RLS and no grants, so their absence aborts the migration.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'runtime_role')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'admin_role') THEN
    RAISE EXCEPTION 'RLS setup: runtime_role and admin_role must exist before migrations run (create-db-roles, or provider-managed users)';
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
