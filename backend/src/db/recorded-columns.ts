// review:unreviewed

/**
 * The camelCase columns whose old and new values an activity records in `changes`, by table name.
 * CDC refuses at boot a missing column, a secret column and any product table, whose content an activity never copies.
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
