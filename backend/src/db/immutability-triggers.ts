// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, hierarchy, toColumnName } from 'shared';
import { functionSql, literal, triggerSql } from '#/db/sql-objects';
import { holdsReplaceableFiles, replaceStampColumn, storageColumnsOf } from '#/db/storage-columns';
import { entityTables } from '#/tables';

const baseEntityColumns = ['id', 'entity_type', 'created_at'] as const;
const membershipChannelIdColumns = appConfig.channelEntityTypes.map((type) => toColumnName(appConfig.entityIdColumnKeys[type]));

/** `organization_id` and the link code never change either; the ancestor ids below the organization change when a row moves. */
const productImmutableColumns = [...baseEntityColumns, 'organization_id', 'link_code'] as const;

/** No `user_id`: the account that claims an invitation sets it. `organization_id` is one of the channel id columns. */
const invitationImmutableColumns = ['channel_id', 'channel_type', ...membershipChannelIdColumns] as const;

/** Columns no update of a membership may change. */
export const membershipImmutableColumns = [...invitationImmutableColumns, 'user_id'] as const;

/** What an update may not do to a table's columns. */
interface ColumnRules {
  /** Columns that keep the value they were inserted with. */
  fixed?: readonly string[];
  /** Columns whose `ON DELETE SET NULL` key may clear them; no write sets another value. */
  onlyCleared?: readonly string[];
  /** Columns one write sets from null and no later write changes or clears. */
  writeOnce?: readonly string[];
  /** Expiry columns, which only move earlier; null (no expiry) is the latest value. */
  onlyEarlier?: readonly string[];
  /** Stamps of an act that repeats, which only move later; null (never) is the earliest value. */
  onlyLater?: readonly string[];
  /** Storage key maps where stored object entries must stay; local entries (`isLocalStorageKey`) may change. */
  keepsStoredKeys?: readonly string[];
  /** The stamp whose move lets `keepsStoredKeys` entries change: a replace writes both. */
  replaceStamp?: string;
}

/** SQL expression aggregating entries of `OLD.<col>` that reference stored objects into one jsonb object. */
export const storedKeysOf = (col: string) =>
  `COALESCE((SELECT jsonb_object_agg(stored.key, stored.value) FROM jsonb_each(OLD.${col}) AS stored
        WHERE stored.value #>> '{}' <> '' AND stored.value #>> '{}' NOT LIKE 'blob:%'), '{}'::jsonb)`;

/** A guard trigger function, run as the writer, that raises an error to reject a write. */
const guardFunctionSql = (name: string, body: string) =>
  functionSql({ name, returns: 'trigger', language: 'plpgsql', security: 'unpinnedInvoker', body });

/** The columns a rule set reads; every rule rejects only an update that moves its column. */
const ruleColumns = ({ fixed = [], onlyCleared = [], writeOnce = [], onlyEarlier = [], onlyLater = [], keepsStoredKeys = [] }: ColumnRules) => [
  ...fixed,
  ...onlyCleared,
  ...writeOnce,
  ...onlyEarlier,
  ...onlyLater,
  ...keepsStoredKeys,
];

/** Raises unmapped SQLSTATE 23000; a rejected update returns 500 and logs the trigger name. */
function columnRulesSql(name: string, rules: ColumnRules): string {
  const { fixed = [], onlyCleared = [], writeOnce = [], onlyEarlier = [], onlyLater = [], keepsStoredKeys = [], replaceStamp } = rules;
  const unlessReplaced = replaceStamp ? ` AND NEW.${replaceStamp} IS NOT DISTINCT FROM OLD.${replaceStamp}` : '';
  const guard = [
    ...fixed.map((col) => `NEW.${col} IS DISTINCT FROM OLD.${col}`),
    ...onlyCleared.map((col) => `(NEW.${col} IS NOT NULL AND NEW.${col} IS DISTINCT FROM OLD.${col})`),
    ...writeOnce.map((col) => `(OLD.${col} IS NOT NULL AND NEW.${col} IS DISTINCT FROM OLD.${col})`),
    ...onlyEarlier.map((col) => `(OLD.${col} IS NOT NULL AND (NEW.${col} IS NULL OR NEW.${col} > OLD.${col}))`),
    ...onlyLater.map((col) => `(OLD.${col} IS NOT NULL AND (NEW.${col} IS NULL OR NEW.${col} < OLD.${col}))`),
    ...keepsStoredKeys.map((col) => `(NEW.${col} IS DISTINCT FROM OLD.${col} AND NOT NEW.${col} @> ${storedKeysOf(col)}${unlessReplaced})`),
  ].join('\n       OR ');
  const columns = ruleColumns(rules).join(', ');

  return guardFunctionSql(
    name,
    `BEGIN
  IF ${guard} THEN
    RAISE EXCEPTION 'Cannot modify immutable columns (%) on %', ${literal(columns)}, TG_TABLE_NAME
      USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;`,
  );
}

/** Rejects every update of an append-only table. */
const appendOnly = 'append_only_immutable_row';

/** Only the owner's privileges admit a write or TRUNCATE, whatever another login holds; a foreign key cascade has them. */
const adminOnlyWrite = 'admin_only_write_row';

const otherGuardsSql = [
  guardFunctionSql(
    appendOnly,
    `BEGIN
  RAISE EXCEPTION 'Table % is append-only: updates are not allowed', TG_TABLE_NAME
    USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
END;`,
  ),
  guardFunctionSql(
    adminOnlyWrite,
    `BEGIN
  IF NOT pg_catalog.pg_has_role(current_user, (SELECT relowner FROM pg_catalog.pg_class
    WHERE oid = COALESCE(pg_catalog.pg_partition_root(TG_RELID), TG_RELID)), 'USAGE') THEN
    RAISE EXCEPTION 'Table % is not writable by %', TG_TABLE_NAME, current_user
      USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;`,
  ),
];

const columnRulesFunction = (tableName: string) => `${tableName}_immutable_keys`;

/** `created_by` keeps its actor, or loses it when that actor row goes. */
const entityRules: ColumnRules = { fixed: baseEntityColumns, onlyCleared: ['created_by'] };

/** Tombstones are never cleared: stored files are queued for removal and offline clients drop the row. */
const productRules: ColumnRules = { ...entityRules, fixed: productImmutableColumns, writeOnce: ['deleted_at'] };

/** Product file tables also freeze the row's bucket and stored file keys. */
const productFileRules: ColumnRules = { ...productRules, fixed: [...productImmutableColumns, 'bucket_name'], keepsStoredKeys: ['keys'] };

/** Replaceable file tables allow removing a stored key only when advancing `replaceStampColumn`. */
const replaceableFileRules: ColumnRules = { ...productFileRules, onlyLater: [replaceStampColumn], replaceStamp: replaceStampColumn };

/** A row of any other table with `organization_id` stays in its tenant. */
const tenantRowFunction = 'tenant_row_immutable_keys';

/** Rules that several tables share, by function name. */
const sharedRules: Record<string, ColumnRules> = {
  base_entity_immutable_keys: entityRules,
  product_entity_immutable_keys: productRules,
  product_file_immutable_keys: productFileRules,
  product_replaceable_file_immutable_keys: replaceableFileRules,
  membership_immutable_keys: { fixed: membershipImmutableColumns },
  // The address is who may claim the role.
  invitation_immutable_keys: { fixed: [...invitationImmutableColumns, 'email'] },
  [tenantRowFunction]: { fixed: ['organization_id'] },
};

/** A channel's ancestor ids never change: the rows of its subtree carry them. */
const channelRulesByTable: Record<string, ColumnRules> = Object.fromEntries(
  appConfig.channelEntityTypes.flatMap((type) => {
    const ancestorColumns = hierarchy.getOrderedAncestors(type).map((ancestor) => toColumnName(appConfig.entityIdColumnKeys[ancestor]));
    return ancestorColumns.length ? [[getTableName(entityTables[type]), { ...entityRules, fixed: [...baseEntityColumns, ...ancestorColumns] }]] : [];
  }),
);

const storesFiles = (tableName: string) => ['bucket_name', 'keys'].every((column) => storageColumnsOf(tableName).includes(column));

const productFunction = (tableName: string) => {
  if (!storesFiles(tableName)) return 'product_entity_immutable_keys';
  return holdsReplaceableFiles(tableName) ? 'product_replaceable_file_immutable_keys' : 'product_file_immutable_keys';
};

/**
 * Immutable columns omitted from update schemas; a rejection here indicates a server bug.
 * A column an `ON DELETE SET NULL` key clears is left out or `onlyCleared`.
 */
const columnRulesByTable: Record<string, ColumnRules> = {
  // What a demo or a test tenant may do follows from its kind.
  tenants: { fixed: ['kind'] },
  actors: { fixed: ['kind'] },
  sessions: {
    fixed: ['user_id', 'kind', 'secret_hash', 'auth_method', 'browser_key_hash', 'created_at'],
    writeOnce: ['revoked_at', 'revocation_reason'],
    onlyEarlier: ['expires_at'],
  },
  // A redeem moves `expires_at` to the end of its single-use window, which may lie later.
  tokens: {
    fixed: ['kind', 'email', 'organization_id', 'secret_hash', 'invitation_id', 'session_id'],
    writeOnce: ['user_id', 'redeemed_at'],
  },
  identities: { fixed: ['user_id', 'kind', 'provider', 'subject', 'organization_id'] },
  emails: { fixed: ['user_id', 'email'] },
  passkeys: { fixed: ['user_id', 'credential_id', 'public_key'] },
  totps: { fixed: ['user_id', 'secret'] },
  api_keys: { fixed: ['actor_id', 'organization_id', 'hash', 'scopes'], writeOnce: ['revoked_at'], onlyEarlier: ['expires_at'] },
  service_accounts: { fixed: ['organization_id'] },
  // A registration gives an LTI connection its client id, once.
  connections: { fixed: ['organization_id', 'kind', 'federation', 'issuer'], writeOnce: ['client_id'] },
  // A context's launches and member lists admit people to the channel it became.
  lti_contexts: { fixed: [...invitationImmutableColumns, 'issuer', 'context_id'] },
  lti_context_memberships: { fixed: ['context_id', 'membership_id'] },
  lti_installations: { fixed: ['service_account_id'], writeOnce: ['approved_at'] },
  lti_resource_links: { fixed: ['id', ...invitationImmutableColumns, 'installation_id'] },
  // A notification stays in its recipient's inbox, about its subject.
  notifications: { fixed: ['organization_id', 'user_id', 'subject_id'] },
  oauth_clients: { fixed: ['organization_id'] },
  signing_keys: { fixed: ['alg', 'private_jwk'] },
};

/** Every column rule, by the name of its function. */
const rulesByFunction: Record<string, ColumnRules> = {
  ...sharedRules,
  ...Object.fromEntries(
    Object.entries({ ...channelRulesByTable, ...columnRulesByTable }).map(([tableName, rules]) => [columnRulesFunction(tableName), rules]),
  ),
};

const channelTableNames = appConfig.channelEntityTypes.map((type) => getTableName(entityTables[type]));
const productTableNames = appConfig.productEntityTypes.map((type) => getTableName(entityTables[type]));

/**
 * The trigger's `WHEN` for a column rule function: Postgres calls the function only for an update that moves a column it reads.
 * @returns undefined for a guard without column rules, which runs on every update.
 */
const movesRuleColumn = (fn: string): string | undefined => {
  const rules = rulesByFunction[fn];
  if (!rules) return undefined;
  return ruleColumns(rules)
    .map((col) => `OLD.${col} IS DISTINCT FROM NEW.${col}`)
    .join(' OR ');
};

/** Each table's BEFORE UPDATE guard function. */
const guardByTable: Record<string, string> = {
  ...Object.fromEntries(
    channelTableNames.map((name) => [name, channelRulesByTable[name] ? columnRulesFunction(name) : 'base_entity_immutable_keys']),
  ),
  ...Object.fromEntries(productTableNames.map((name) => [name, productFunction(name)])),
  memberships: 'membership_immutable_keys',
  invitations: 'invitation_immutable_keys',
  ...Object.fromEntries(Object.keys(columnRulesByTable).map((tableName) => [tableName, columnRulesFunction(tableName)])),
  activities: appendOnly,
};

/** Tables only their owner writes or truncates: they decide system admins and what CDC's history holds. */
export const adminOnlyWriteTables = ['system_roles', 'activities', 'sync_state', 'sync_incidents', 'sync_bulk_writes'];

/**
 * The guard functions and their triggers.
 * @param tenantTables Every table with an `organization_id` column: one without a guard above gets `organization_id` fixed.
 * @returns The SQL, and the tables that got only the tenant guard.
 */
export function immutabilitySql(tenantTables: readonly string[]): { sql: string; tenantOnlyTables: string[] } {
  const tenantOnlyTables = tenantTables.filter((tableName) => !(tableName in guardByTable));
  const guards = { ...guardByTable, ...Object.fromEntries(tenantOnlyTables.map((tableName) => [tableName, tenantRowFunction])) };

  const functions = [...Object.entries(rulesByFunction).map(([name, rules]) => columnRulesSql(name, rules)), ...otherGuardsSql];
  const updateTriggers = Object.entries(guards).map(([table, fn]) =>
    triggerSql({ name: `${table}_immutable_keys_trigger`, table, event: 'BEFORE UPDATE', forEach: 'ROW', function: fn, when: movesRuleColumn(fn) }),
  );
  // A TRUNCATE fires no row trigger, so a statement trigger runs the same check.
  const writeTriggers = adminOnlyWriteTables.flatMap((table) => [
    triggerSql({
      name: `${table}_admin_only_write_trigger`,
      table,
      event: 'BEFORE INSERT OR UPDATE OR DELETE',
      forEach: 'ROW',
      function: adminOnlyWrite,
    }),
    triggerSql({ name: `${table}_admin_only_truncate_trigger`, table, event: 'BEFORE TRUNCATE', forEach: 'STATEMENT', function: adminOnlyWrite }),
  ]);

  return { sql: [...functions, [...updateTriggers, ...writeTriggers].join('\n')].join('\n--> statement-breakpoint\n'), tenantOnlyTables };
}
