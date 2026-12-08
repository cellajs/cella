import { getTableName } from 'drizzle-orm';
import { appConfig, hierarchy, toColumnName } from 'shared';
import { storageColumnsOf } from '#/db/storage-columns';
import { entityTables } from '#/tables';

const baseEntityColumns = ['id', 'tenant_id', 'entity_type', 'created_at', 'created_by'] as const;
const membershipChannelIdColumns = appConfig.channelEntityTypes.map((type) => toColumnName(appConfig.entityIdColumnKeys[type]));

/** Every product table carries `organization_id`, which never changes either; the ancestor ids below it change with a move. */
const productImmutableColumns = [...baseEntityColumns, 'organization_id'] as const;

/** Invitations allow a mutable user_id, for the account that claims one. */
const invitationImmutableColumns = ['tenant_id', 'channel_id', 'channel_type', ...membershipChannelIdColumns] as const;

/** Memberships include user_id. */
export const membershipImmutableColumns = [...invitationImmutableColumns, 'user_id'] as const;

interface TableImmutabilityConfig {
  tableName: string;
  functionName: string;
}

/** What an update may not do to a table's columns. */
interface ColumnRules {
  /** Columns that keep the value they were inserted with. */
  fixed?: readonly string[];
  /** Columns one write sets from null and no later write changes or clears. */
  writeOnce?: readonly string[];
  /** Expiry columns, which only move earlier; null (no expiry) is the latest value. */
  onlyEarlier?: readonly string[];
  /**
   * Jsonb maps of storage keys: an entry that names a stored object stays as it is. An entry may be added, and a local
   * one (empty or a `blob:` URL, `isLocalStorageKey` in shared/storage-key.ts) replaced.
   */
  keepsStoredKeys?: readonly string[];
}

/** The entries of `OLD.<col>` that name a stored object, as one jsonb object. */
const storedKeysOf = (col: string) =>
  `COALESCE((SELECT jsonb_object_agg(stored.key, stored.value) FROM jsonb_each(OLD.${col}) AS stored
        WHERE stored.value #>> '{}' <> '' AND stored.value #>> '{}' NOT LIKE 'blob:%'), '{}'::jsonb)`;

/**
 * Raises when an update breaks a column's rule. `IS DISTINCT FROM` catches NULL-to-value transitions. The refusal is
 * SQLSTATE 23000 with the trigger as its constraint. No error mapping knows the code: a firing answers 500, and its
 * log line names the trigger.
 */
function buildFunctionSQL(functionName: string, { fixed = [], writeOnce = [], onlyEarlier = [], keepsStoredKeys = [] }: ColumnRules): string {
  const guard = [
    ...fixed.map((col) => `NEW.${col} IS DISTINCT FROM OLD.${col}`),
    ...writeOnce.map((col) => `(OLD.${col} IS NOT NULL AND NEW.${col} IS DISTINCT FROM OLD.${col})`),
    ...onlyEarlier.map((col) => `(OLD.${col} IS NOT NULL AND (NEW.${col} IS NULL OR NEW.${col} > OLD.${col}))`),
    ...keepsStoredKeys.map((col) => `(NEW.${col} IS DISTINCT FROM OLD.${col} AND NOT NEW.${col} @> ${storedKeysOf(col)})`),
  ].join('\n       OR ');

  return `
CREATE OR REPLACE FUNCTION ${functionName}() RETURNS TRIGGER AS $$
BEGIN
  IF ${guard} THEN
    RAISE EXCEPTION 'Cannot modify immutable columns (%) on %', '${[...fixed, ...writeOnce, ...onlyEarlier, ...keepsStoredKeys].join(', ')}', TG_TABLE_NAME
      USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`;
}

/** Trigger names. Exported so the side-effect migration emits the same names this file does. */
export const immutableKeysTriggerName = (tableName: string) => `${tableName}_immutable_keys_trigger`;
export const adminOnlyWriteTriggerName = (tableName: string) => `${tableName}_admin_only_write_trigger`;
export const adminOnlyTruncateTriggerName = (tableName: string) => `${tableName}_admin_only_truncate_trigger`;

const appendOnlyImmutabilityFunctionSQL = `
CREATE OR REPLACE FUNCTION append_only_immutable_row() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only: updates are not allowed', TG_TABLE_NAME
    USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;`;

/**
 * Admits a write or a TRUNCATE only from a role with the privileges of the table's owner, the root's for a partition,
 * whatever the grants: a login a provider adds later is refused too. A foreign key cascade runs as the referencing
 * table's owner and passes.
 */
const adminOnlyWriteFunctionSQL = `
CREATE OR REPLACE FUNCTION admin_only_write_row() RETURNS TRIGGER AS $$
BEGIN
  IF NOT pg_catalog.pg_has_role(current_user, (SELECT relowner FROM pg_catalog.pg_class
    WHERE oid = COALESCE(pg_catalog.pg_partition_root(TG_RELID), TG_RELID)), 'USAGE') THEN
    RAISE EXCEPTION 'Table % is not writable by %', TG_TABLE_NAME, current_user
      USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;`;

const columnRuleFunctionName = (tableName: string) => `${tableName}_immutable_keys`;

/**
 * A channel below the organization keeps the ids of the channels above it: the rows of its subtree carry them, and no
 * write moves a channel to another parent.
 */
const channelRulesByTable: Record<string, ColumnRules> = Object.fromEntries(
  appConfig.channelEntityTypes.flatMap((type) => {
    const ancestorColumns = hierarchy.getOrderedAncestors(type).map((ancestor) => toColumnName(appConfig.entityIdColumnKeys[ancestor]));
    return ancestorColumns.length ? [[getTableName(entityTables[type]), { fixed: [...baseEntityColumns, ...ancestorColumns] }]] : [];
  }),
);

const channelConfigs: TableImmutabilityConfig[] = appConfig.channelEntityTypes.map((t) => {
  const tableName = getTableName(entityTables[t]);
  return { tableName, functionName: channelRulesByTable[tableName] ? columnRuleFunctionName(tableName) : 'base_entity_immutable_keys' };
});

/** A tombstone is never lifted: its stored files are queued for removal, and clients that were away drop the row. */
const productRules: ColumnRules = { fixed: productImmutableColumns, writeOnce: ['deleted_at'] };

/** A product table that stores files in an attachment's shape (`storageColumnsOf`) also keeps which file a row names. */
const productFileRules: ColumnRules = { ...productRules, fixed: [...productImmutableColumns, 'bucket_name'], keepsStoredKeys: ['keys'] };

const storesFiles = (tableName: string) => ['bucket_name', 'keys'].every((column) => storageColumnsOf(tableName).includes(column));

const productConfigs: TableImmutabilityConfig[] = appConfig.productEntityTypes.map((t) => {
  const tableName = getTableName(entityTables[t]);
  return { tableName, functionName: storesFiles(tableName) ? 'product_file_immutable_keys' : 'product_entity_immutable_keys' };
});

const membershipConfigs: TableImmutabilityConfig[] = [
  { tableName: 'memberships', functionName: 'membership_immutable_keys' },
  { tableName: 'invitations', functionName: 'invitation_immutable_keys' },
];

const appendOnlyConfigs: TableImmutabilityConfig[] = [{ tableName: 'activities', functionName: 'append_only_immutable_row' }];

/**
 * Tables outside the entity hierarchy, each with the columns that say what a row is, whose it is or what it proves.
 * No update schema carries one of them, so a refusal here is a server bug. A column whose foreign key sets it null on
 * delete stays out: that update would be refused, and with it the delete.
 */
const columnRulesByTable: Record<string, ColumnRules> = {
  // What a demo or a test tenant may do follows from its kind.
  tenants: { fixed: ['kind'] },
  actors: { fixed: ['kind'] },
  sessions: {
    fixed: ['user_id', 'kind', 'secret_hash', 'auth_strategy', 'browser_key_hash', 'created_at'],
    writeOnce: ['revoked_at', 'revocation_reason'],
    onlyEarlier: ['expires_at'],
  },
  // A redeem moves `expires_at` to the end of its single-use window, which may lie later.
  tokens: {
    fixed: ['kind', 'email', 'tenant_id', 'secret_hash', 'identity_id', 'invitation_id', 'session_id'],
    writeOnce: ['user_id', 'redeemed_at'],
  },
  identities: { fixed: ['user_id', 'kind', 'provider', 'subject', 'tenant_id'] },
  emails: { fixed: ['user_id', 'email'] },
  passkeys: { fixed: ['user_id', 'credential_id', 'public_key'] },
  totps: { fixed: ['user_id', 'secret'] },
  api_keys: { fixed: ['actor_id', 'tenant_id', 'hash', 'scopes'], writeOnce: ['revoked_at'], onlyEarlier: ['expires_at'] },
  service_accounts: { fixed: ['tenant_id'] },
  // A registration gives an LTI connection its client id, once.
  connections: { fixed: ['tenant_id', 'kind', 'federation', 'issuer'], writeOnce: ['client_id'] },
  // The channel a platform's context became: its launches and member lists admit people there.
  lti_contexts: { fixed: [...invitationImmutableColumns, 'issuer', 'context_id'] },
  lti_context_memberships: { fixed: ['context_id', 'membership_id'] },
  lti_installations: { fixed: ['service_account_id'], writeOnce: ['approved_at'] },
  lti_resource_links: { fixed: ['id', ...invitationImmutableColumns, 'installation_id'] },
  oauth_clients: { fixed: ['tenant_id'] },
  signing_keys: { fixed: ['alg', 'private_jwk'] },
};

const columnRuleConfigs: TableImmutabilityConfig[] = Object.keys(columnRulesByTable).map((tableName) => ({
  tableName,
  functionName: columnRuleFunctionName(tableName),
}));

/** Each table with the trigger function that refuses a change of its immutable columns or, for `activities`, any update. */
export const allImmutabilityTables: TableImmutabilityConfig[] = [
  ...channelConfigs,
  ...productConfigs,
  ...membershipConfigs,
  ...columnRuleConfigs,
  ...appendOnlyConfigs,
];

/**
 * Tables only their owner writes or truncates, whatever the grants say: `system_roles` decides who is a system admin,
 * three are the history CDC keeps (the activities, its sync state and its incidents), and a row of `sync_bulk_markers`
 * keeps a transaction out of that history.
 */
export const allAdminOnlyWriteTables: TableImmutabilityConfig[] = [
  'system_roles',
  'activities',
  'sync_state',
  'sync_incidents',
  'sync_bulk_markers',
].map((tableName) => ({ tableName, functionName: 'admin_only_write_row' }));

/** Every trigger function, which the migration emitter creates ahead of the first `CREATE TRIGGER`. */
export const allImmutabilityFunctionsSQL: string[] = [
  buildFunctionSQL('base_entity_immutable_keys', { fixed: baseEntityColumns }),
  buildFunctionSQL('product_entity_immutable_keys', productRules),
  buildFunctionSQL('product_file_immutable_keys', productFileRules),
  buildFunctionSQL('membership_immutable_keys', { fixed: membershipImmutableColumns }),
  // The address is who may claim the role.
  buildFunctionSQL('invitation_immutable_keys', { fixed: [...invitationImmutableColumns, 'email'] }),
  ...Object.entries({ ...channelRulesByTable, ...columnRulesByTable }).map(([tableName, rules]) =>
    buildFunctionSQL(columnRuleFunctionName(tableName), rules),
  ),
  appendOnlyImmutabilityFunctionSQL,
  adminOnlyWriteFunctionSQL,
];
