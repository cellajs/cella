import { getColumns, getTableName } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import type { RetentionAnchor, RetentionKey } from 'shared/retention-schedule';
import { channelTables } from '#/db/channel-tables.app';
import { appPartitionConfigs, appSweepRules, productTables } from '#/db/product-tables.app';
import type { ExpiryRule, PartitionConfig, SweepRule } from '#/tables';

type PeriodOf = { period: RetentionKey; anchor: RetentionAnchor };

/** A period of `appConfig.retention` as a SQL interval literal; 0 days for none. */
export const intervalOf = (period: RetentionKey | null) => `interval '${period ? appConfig.retention[period] : 0} days'`;

// Catalog cloning avoids a duplicate schema definition. The parity test verifies each table,
// partition-column PK, and required non-null control column against Drizzle metadata.
const cellaPartitionConfigs: PartitionConfig[] = [
  { name: 'activities', what: 'Activity history', partitionColumn: 'created_at', interval: '1 week', period: 'activityDays', anchor: 'creation' },
  { name: 'seen_by', what: 'Seen marks', partitionColumn: 'created_at', interval: '1 week', period: 'activityDays', anchor: 'creation' },
  // Per-user notification inbox, aligned with seen_by so retention needs no sweep job.
  { name: 'notifications', what: 'Notifications', partitionColumn: 'created_at', interval: '1 week', period: 'activityDays', anchor: 'creation' },
];

/** Cella's entries followed by the app's (`appPartitionConfigs` in product-tables.app.ts); the verify block and parity test read this list. */
export const partitionConfigs: PartitionConfig[] = [
  ...cellaPartitionConfigs,
  ...appPartitionConfigs.map(({ table, ...config }) => ({ name: getTableName(table), ...config })),
];

/** The condition under which `column` of the swept table names no row of any of `tables`; true without a table. */
const namesNoRowOf = (tables: string[], column: string, cast = ''): string =>
  tables.map((table) => `NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.id${cast} = ${column})`).join(' AND ') || 'true';

const channelTableNames = Object.values(channelTables).map((table) => getTableName(table()));

/** Product tables, whose tombstones go `tombstonePeriod` after the delete; their deletes feed the deletion queue. */
export const tombstoneTables = Object.values(productTables).map((table) => getTableName(table()));

export const tombstonePeriod = { period: 'deletedItemsDays', anchor: 'delete' } as const satisfies PeriodOf;

/** The periods the hourly `tenants-removal` job applies (`removeDueTenants`); a demo's through the `expiresAt` its creation sets. */
export const tenantPeriods = {
  deleted: { period: 'deletedTenantDays', anchor: 'delete' },
  demo: { period: 'demoTenantDays', anchor: 'creation' },
} as const satisfies Record<string, PeriodOf>;

/**
 * Copies outside the live data, which the deploy engine expires after `appConfig.retention.backupDays`, the key it
 * reads for the database's daily backups, the backup and dump before a reset or a teardown and the upload buckets' versions.
 */
export const copyRules = [
  { what: 'Database backups', period: 'backupDays', anchor: 'creation' },
  { what: 'The backup and dump taken before a database reset or a teardown', period: 'backupDays', anchor: 'creation' },
  { what: 'Earlier versions of uploaded files', period: 'backupDays', anchor: 'replacement' },
] as const satisfies (PeriodOf & { what: string })[];

/**
 * Plain tables swept row by row by the same procedure: too small to justify partitions, and a plain `id` primary key
 * keeps them referenceable. The app's rules (`appSweepRules` in product-tables.app.ts) follow cella's.
 */
export const sweepRules: SweepRule[] = [
  {
    table: 'sessions',
    what: 'Sessions',
    period: 'sessionDaysAfterExpiry',
    anchor: 'end',
    aged: ({ after }) => `coalesce(revoked_at, expires_at) < now() - ${after}`,
  },
  {
    table: 'tokens',
    what: 'Single-use tokens, such as sign-in links and codes',
    period: 'tokenDaysAfterExpiry',
    anchor: 'expiry',
    aged: ({ after }) => `expires_at < now() - ${after}`,
  },
  {
    table: 'devices',
    what: 'Known devices',
    period: 'deviceDaysSinceSignIn',
    anchor: 'lastSignIn',
    aged: ({ after }) => `last_sign_in_at < now() - ${after}`,
  },
  {
    table: 'devices',
    what: 'Known devices beyond the cap per user',
    period: null,
    anchor: 'cap',
    cap: 'maxDevicesPerUser',
    aged: ({ cap }) => `(user_id, device_id_hash) IN (SELECT user_id, device_id_hash FROM (SELECT user_id, device_id_hash,
      row_number() OVER (PARTITION BY user_id ORDER BY last_sign_in_at DESC) AS position FROM devices) ranked
      WHERE position > ${cap})`,
  },
  {
    table: 'api_keys',
    what: 'API keys',
    period: 'apiKeyDaysAfterEnd',
    anchor: 'end',
    aged: ({ after }) => `coalesce(revoked_at, expires_at) < now() - ${after}`,
  },
  { table: 'passkey_challenges', what: 'Passkey challenges', period: null, anchor: 'expiry', aged: () => 'expires_at < now()' },
  {
    table: 'oidc_payloads',
    what: 'OAuth server records, such as grants and codes',
    period: null,
    anchor: 'expiry',
    aged: () => 'expires_at < now()',
  },
  {
    table: 'oidc_payloads',
    what: 'OAuth server records once used',
    period: 'oidcPayloadDaysAfterUse',
    anchor: 'use',
    aged: ({ after }) => `consumed_at < now() - ${after}`,
  },
  {
    table: 'requests',
    what: 'Contact messages, waitlist entries and info requests',
    period: 'requestDays',
    anchor: 'creation',
    aged: ({ after }) => `created_at < now() - ${after}`,
  },
  // A pending invitation ages from the later of the publish that released it (`status_changed_at`, else its creation)
  // and the last manager's send that vouches for it (`updated_at`): a manager's resend extends it, the one from its link
  // does not. A declined one goes when its hold ends. A held one never ages: it goes with its draft channel.
  {
    table: 'invitations',
    what: 'Pending invitations',
    period: 'invitationDays',
    anchor: 'lastChange',
    aged: ({ after }) => `status = 'pending' AND greatest(status_changed_at, updated_at) < now() - ${after}`,
  },
  {
    table: 'invitations',
    what: 'Declined invitations',
    period: 'declinedInvitationHoldDays',
    anchor: 'refusal',
    aged: ({ after }) => `status = 'declined' AND status_changed_at < now() - ${after}`,
  },
  {
    table: 'rate_limits',
    what: 'Rate limit counters',
    period: 'rateLimitDaysAfterWindow',
    anchor: 'windowEnd',
    aged: ({ after }) => `expire < now() - ${after}`,
  },
  // An LTI connection stays pending only while its platform answers the registration: one left over is a failed one.
  {
    table: 'connections',
    what: 'LTI connections a registration left pending',
    period: 'pendingLtiConnectionDays',
    anchor: 'creation',
    aged: ({ after }) => `kind = 'lti' AND status = 'pending' AND created_at < now() - ${after}`,
  },
  // An account an LTI member import made for someone who never launched goes once nothing holds it: no membership, and
  // the connection that made it is gone. Its actor goes too: such an account wrote nothing.
  {
    table: 'actors',
    what: 'Accounts an LTI member import made for someone who never launched',
    period: 'unlaunchedLtiAccountDays',
    anchor: 'creation',
    aged: ({ after }) => `kind = 'user' AND last_sign_in_at IS NULL
      AND id IN (SELECT user_id FROM identities WHERE kind = 'lti' AND last_sign_in_at IS NULL AND connection_id IS NULL
        AND created_at < now() - ${after})
      AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = actors.id)`,
  },
  {
    table: 'push_subscriptions',
    what: 'Push subscriptions',
    period: 'pushSubscriptionDaysUnseen',
    anchor: 'lastSeen',
    aged: ({ after }) => `last_seen_at < now() - ${after}`,
  },
  {
    table: 'push_subscriptions',
    what: 'Push subscriptions beyond the cap per user',
    period: null,
    anchor: 'cap',
    cap: 'maxPushSubscriptionsPerUser',
    aged: ({ cap }) => `id IN (SELECT id FROM (SELECT id,
      row_number() OVER (PARTITION BY user_id ORDER BY last_seen_at DESC, id DESC) AS position FROM push_subscriptions) ranked
      WHERE position > ${cap})`,
  },
  // A marker tells of writes no activity records: it stays as long as the activities would have.
  {
    table: 'sync_bulk_markers',
    what: 'Markers of transactions the activity history leaves out, such as a migration',
    period: 'activityDays',
    anchor: 'creation',
    aged: ({ after }) => `created_at < now() - ${after}`,
  },
  // Counters of a removed channel or product: the CDC worker writes them and nothing else deletes them.
  {
    table: 'channel_counters',
    what: 'Counters of a removed channel',
    period: null,
    anchor: 'removal',
    aged: () => namesNoRowOf(channelTableNames, 'channel_counters.channel_key', '::text'),
  },
  {
    table: 'product_counters',
    what: 'Counters of a removed product',
    period: null,
    anchor: 'removal',
    aged: () => namesNoRowOf(tombstoneTables, 'product_counters.product_id'),
  },
  ...appSweepRules,
];

/**
 * Product rows that end as tombstones on a date of their own (`ExpiryRule`), before the tombstones of the deleted-items
 * period are removed. An export counts from when it was ready; one that never was, from its last change. No volume
 * starts after `bundleStartWindowMs`, and a packing job ends within hours: a zip is stored before the queue reads its key.
 */
export const expiryRules: ExpiryRule[] = [
  {
    entityType: 'bundle',
    what: 'Exports and their zips',
    period: 'bundleDaysAfterReady',
    anchor: 'completion',
    aged: ({ after }) => `status = 'ready' AND ready_at < now() - ${after}`,
  },
  {
    entityType: 'bundle',
    what: 'Exports that never became ready',
    period: 'unfinishedBundleDays',
    anchor: 'lastChange',
    aged: ({ after }) => `status <> 'ready' AND coalesce(updated_at, created_at) < now() - ${after}`,
  },
];

/** The table an expiry rule soft-deletes in. */
export const expiryTableOf = ({ entityType }: ExpiryRule) => getTableName(productTables[entityType]());

/** A sweep rule's condition, rendered from the period and the cap it names. */
export const agedSql = ({ period, cap, aged }: SweepRule): string => aged({ after: intervalOf(period), cap: cap ? appConfig[cap] : 0 });

/** A host column through which a live host row keeps an embedded row: an id array, or the one id of a hydrated reference. */
export interface HostReference {
  table: string;
  column: string;
  isArray: boolean;
}

/** The table of an owned embedding with every host column that names its rows: an embedding of any lifecycle keeps a row. */
export interface UnreferencedRule {
  table: string;
  hosts: HostReference[];
}

/** One rule per product type that `appConfig.productEmbeddings` embeds with lifecycle `owned`; throws on a host column no table holds. */
function resolveUnreferencedRules(): UnreferencedRule[] {
  const embeddings = appConfig.productEmbeddings;
  const ownedTypes = new Set(embeddings.filter(({ lifecycle }) => lifecycle === 'owned').map(({ embeddedProductType }) => embeddedProductType));

  return [...ownedTypes].map((embeddedType) => ({
    table: getTableName(productTables[embeddedType]()),
    hosts: embeddings
      .filter(({ embeddedProductType }) => embeddedProductType === embeddedType)
      .map(({ hostProductType, hostColumn }) => {
        const hostTable = productTables[hostProductType]();
        // Widened for the column the config names.
        const columns: Record<string, AnyPgColumn> = getColumns(hostTable);
        const column = columns[hostColumn] ?? columns[`${hostColumn}Id`];
        if (!column) throw new Error(`productEmbeddings: column "${hostColumn}" not found on "${hostProductType}" table`);
        return { table: getTableName(hostTable), column: column.name, isArray: hostColumn in columns };
      }),
  }));
}

export const unreferencedRules = resolveUnreferencedRules();

/** A row of an owned embedding that no live host names is soft-deleted this long after its creation. */
export const unreferencedPeriod = { period: 'unreferencedItemsDays', anchor: 'creation' } as const satisfies PeriodOf;
