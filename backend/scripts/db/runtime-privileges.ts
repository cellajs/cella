// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbOrTx } from '#/db/db';
import { appRuntimePrivileges, appTenantTablesOutsideRls, productTables } from '#/db/product-tables.app';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { entityTables, type RuntimePrivilege } from '#/tables';

/** Tables in public that carry an organization_id, the tenant column; a partition goes with its parent. */
async function findTenantTables(db: DbOrTx): Promise<string[]> {
  const rows = await db.execute<{ name: string }>(
    sql`SELECT c.relname::text AS name FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
    'objects',
  );
  return rows.map(({ name }) => name);
}

/**
 * Classifies the database's tables for RLS and privileges; the policies live in the Drizzle schema files
 * (`pgPolicy()`). A table with an organization_id is under RLS, with its one tenant policy, unless `tenantTablesOutsideRls` lists it.
 */
export async function classifyRlsTables(db: DbOrTx): Promise<{
  rlsTables: string[];
  runtimePrivileges: Record<string, RuntimePrivilege[]>;
  relayPrivileges: Record<string, RuntimePrivilege[]>;
  relayLockedTables: string[];
  definerFedTables: string[];
  tablesWithoutTenant: string[];
}> {
  // Channel entity and membership tables use application-layer guards for access control.
  const channelTableNames = appConfig.channelEntityTypes.map((entityType) => getTableName(entityTables[entityType]));
  const membershipTableNames = [getTableName(membershipsTable), getTableName(invitationsTable)];
  const productTableNames = Object.values(productTables).map((table) => getTableName(table()));

  // Owned by `admin_role` and written only by its definer triggers: a request writes no row of its own.
  const definerFedTables = ['deleted_storage'];

  // Tables with an organization_id and no tenant policy, each with its reason.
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
    activities: 'written only by CDC, never by a request',
    active_days: "a user's own, stamped outside a tenant transaction: the pair outlives a membership and goes with the user row too",
    ...Object.fromEntries(definerFedTables.map((t) => [t, 'written only by a definer trigger, never by a request'])),
    ...appTenantTablesOutsideRls,
  };
  // An app's allowlist moves no product entity or Yjs table out of RLS.
  const tenantTablesUnderRls = (await findTenantTables(db)).filter((table) => !Object.hasOwn(tenantTablesOutsideRls, table));
  const rlsTables = [...new Set([...productTableNames, getTableName(yjsDocumentsTable), getTableName(yjsUpdatesTable), ...tenantTablesUnderRls])];

  const crud: RuntimePrivilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
  const read: RuntimePrivilege[] = ['SELECT'];
  const withoutDelete: RuntimePrivilege[] = ['SELECT', 'INSERT', 'UPDATE'];
  const withoutUpdate: RuntimePrivilege[] = ['SELECT', 'INSERT', 'DELETE'];
  // A table no entry lists gets no privilege, and an entry of the app's map overrides the one here.
  const runtimePrivileges: Record<string, RuntimePrivilege[]> = {
    ...Object.fromEntries([...rlsTables, ...channelTableNames, ...membershipTableNames].map((t) => [t, crud])),
    // A request deletes a product row by its tombstone; the retention run hard-deletes it as the owner.
    ...Object.fromEntries(productTableNames.map((t) => [t, withoutDelete])),
    // A request appends to an update log and retires it; the document row keeps UPDATE for the FOR KEY SHARE an append takes.
    [getTableName(yjsUpdatesTable)]: withoutUpdate,
    // A tenant and its organization are deleted only by `delete_due_tenant`, which the owner calls.
    [getTableName(entityTables.organization)]: withoutDelete,
    tenants: withoutDelete,
    actors: crud,
    // A request revokes or updates these rows; the retention run or a parent's cascade deletes them as the owner.
    service_accounts: withoutDelete,
    api_keys: withoutDelete,
    lti_installations: withoutDelete,
    lti_contexts: withoutDelete,
    devices: withoutDelete,
    notification_preferences: withoutDelete,
    active_days: withoutDelete,
    // Written once, then deleted.
    oauth_clients: withoutUpdate,
    passkey_challenges: withoutUpdate,
    lti_resource_links: crud,
    lti_context_memberships: crud,
    signing_keys: crud,
    oidc_payloads: crud,
    users: crud,
    // `session:issue` (backend/scripts/issue-session.ts) deletes its own ended sessions on the runtime pool.
    sessions: crud,
    tokens: crud,
    passkeys: crud,
    identities: crud,
    totps: crud,
    submissions: crud,
    emails: crud,
    rate_limits: crud,
    connections: crud,
    // The API inserts seen marks, view counts and notifications; CDC, seeds and retention write the rest as the owner.
    channel_counters: read,
    product_counters: withoutDelete,
    seen_by: ['SELECT', 'INSERT'],
    notifications: withoutDelete,
    // Definer-fed: the hourly purge reads the deletion queue and clears what it handled.
    deleted_storage: ['SELECT', 'DELETE'],
    // CDC writes the sync state and its incident log; the API only reads them.
    system_roles: read,
    sync_state: read,
    sync_incidents: read,
    // History only CDC writes and no runtime code reads, and the bulk write rows only a migration writes.
    activities: [],
    sync_bulk_writes: [],
    ...appRuntimePrivileges,
  };

  // The relay trusts the API-signed token: it reads the product row a document belongs to and lists tenants to sweep.
  // A table no entry lists gets no privilege.
  const relayPrivileges: Record<string, RuntimePrivilege[]> = {
    ...Object.fromEntries(productTableNames.map((t) => [t, read])),
    tenants: read,
    [getTableName(yjsDocumentsTable)]: crud,
    [getTableName(yjsUpdatesTable)]: withoutUpdate,
    rate_limits: crud,
  };
  // FOR SHARE in a seed needs UPDATE on a column: the relay gets `id`, which the immutable-keys trigger keeps fixed.
  const relayLockedTables = productTableNames;

  // Tables without an organization_id that key to a tenant table; the release verify rejects any other.
  // A table that holds a tenant's rows carries an organization_id.
  const tablesWithoutTenant: Record<string, string> = {
    sessions: "a user's sign-in spans tenants; its connection identifies the trust it came through",
    lti_installations: "extends its service account, one tenant's row, and is read only through it",
    lti_context_memberships: "extends its LTI context and membership, one tenant's rows, and is read only through them",
  };

  return {
    rlsTables,
    runtimePrivileges,
    relayPrivileges,
    relayLockedTables,
    definerFedTables,
    tablesWithoutTenant: Object.keys(tablesWithoutTenant),
  };
}

/**
 * Functions in `public` `runtime_role` executes; every release revokes EXECUTE on any other from it and PUBLIC.
 * A trigger needs no EXECUTE on its function, but the writer needs EXECUTE on any function that function calls.
 * A `definer` runs as `admin_role` with `search_path` pinned, which the verify asserts, and checks its own input.
 * The verify rejects EXECUTE on any other definer function.
 */
export const runtimeFunctions = [
  // Search filters (`searchFilter`).
  { name: 'fold_search', definer: false },
  // `runtime_role` reads product tables only inside a tenant, which a share's short link does not name.
  // The function returns organization, type and id for an exact code; the read under that tenant decides.
  { name: 'find_shared_row', definer: true },
  // The same for a link code, which identifies a row of any product type and opens none.
  { name: 'find_linked_row', definer: true },
];

/** A table name as a quoted identifier: the catalog supplies the names of RLS tables. */
export const quotedTable = (table: string) => `"${table.replaceAll('"', '""')}"`;

const grantStatements = (privilegesByTable: Record<string, RuntimePrivilege[]>, login: string): string =>
  Object.entries(privilegesByTable)
    .filter(([, privileges]) => privileges.length > 0)
    .map(([table, privileges]) => `  GRANT ${privileges.join(', ')} ON ${quotedTable(table)} TO ${login};`)
    .join('\n');

/**
 * Gives `runtime_role`, `yjs_role` and `admin_role` their privileges in `public` from none.
 * Runs after the migrations at every release (`migrate-database.ts`) and in the test setup.
 * A privilege given outside the migrations ends at the next release, and a `search_path` a restore dropped comes back.
 * It alters no login but the owner's own: a provider's user is the provider's to alter.
 */
export async function runtimePrivilegesSql(db: DbOrTx): Promise<string> {
  const { runtimePrivileges, relayPrivileges, relayLockedTables } = await classifyRlsTables(db);
  return `DO $$
DECLARE
  schema_name name;
BEGIN
  -- A provider's permission level or a restore can leave a login CREATE. Where the owner gave it, it ends here.
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM runtime_role, yjs_role', current_database());
  FOR schema_name IN
    SELECT nspname FROM pg_namespace
    WHERE (has_schema_privilege('runtime_role', oid, 'CREATE') OR has_schema_privilege('yjs_role', oid, 'CREATE'))
      AND oid <> pg_my_temp_schema()
  LOOP
    BEGIN
      EXECUTE format('REVOKE CREATE ON SCHEMA %I FROM runtime_role, yjs_role', schema_name);
    EXCEPTION WHEN insufficient_privilege THEN
      -- The owner holds nothing on this schema: the verify lists what stays.
      NULL;
    END;
  END LOOP;

  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM runtime_role, yjs_role;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM runtime_role, yjs_role;
${grantStatements(runtimePrivileges, 'runtime_role')}
${grantStatements(relayPrivileges, 'yjs_role')}
${relayLockedTables.map((table) => `  GRANT UPDATE (id) ON ${table} TO yjs_role;`).join('\n')}

  REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC, runtime_role, yjs_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE admin_role REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
  GRANT EXECUTE ON ROUTINE ${runtimeFunctions.map(({ name }) => `public.${name}`).join(', ')} TO runtime_role;

  -- admin_role owns every relation in public (the verify's fix step sets it) and with it each identity sequence.
  -- It owns no routine another login or an extension made, which the revoke above closes to PUBLIC: CDC and the jobs call routines.
  GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO admin_role;

  -- Every owner session, a pool outside createPgConnection and an operator's psql included, resolves names in public
  -- first and its temporary tables last. A role may set its own defaults, and one row per database lets the
  -- databases of one server migrate at once.
  EXECUTE format('ALTER ROLE admin_role IN DATABASE %I SET search_path = public, pg_temp', current_database());
END $$;
`;
}
