// review:unreviewed

/**
 * CamelCase columns whose old/new values are recorded in activity `changes`, by table name.
 * CDC rejects at boot any missing column, secret column, or product table.
 */
export const recordedColumnsByTable = {
  memberships: ['role'],
  invitations: ['role', 'status'],
  system_roles: ['role'],
  tenants: ['status', 'kind'],
  service_accounts: ['status', 'bindings'],
  api_keys: ['scopes', 'expiresAt', 'revokedAt'],
  oauth_clients: ['redirectUris', 'requestedScopes'],
} as const satisfies Record<string, readonly string[]>;

/** Every channel table's recorded columns: who archived or restored it. */
export const channelRecordedColumns = ['archived'] as const;
