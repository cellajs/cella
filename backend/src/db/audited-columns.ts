/**
 * The columns whose old and new value an activity records in `changes`, camelCase keys by table name: who changed a
 * role, a status, a key's scopes or a client's redirects. The CDC worker reads them from the row images of the WAL and
 * refuses at load a column the table lacks, a secret column, and any entry on a product table, whose content an audit
 * record never copies.
 */
export const auditedColumns = {
  memberships: ['role'],
  invitations: ['role', 'status'],
  system_roles: ['role'],
  tenants: ['status', 'kind'],
  service_accounts: ['status', 'bindings'],
  api_keys: ['scopes', 'expiresAt', 'revokedAt'],
  oauth_clients: ['redirectUris', 'requestedScopes'],
} as const satisfies Record<string, readonly string[]>;

/** Every channel table's audited columns: who archived or restored it. */
export const channelAuditedColumns = ['archived'] as const;
