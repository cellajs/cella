// review:unreviewed

import { getColumns, getTableName } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import type { RetentionKey } from 'shared/retention-schedule';
import { objectEntries } from 'shared/utils/object-keys';
import { channelTables } from '#/db/channel-tables.gen';
import { productTables } from '#/db/product-tables.gen';
import { appSweepRules } from '#/db/tables.app';
import type { AgedRows, ExpiryRule, SweepRule } from '#/tables';

/** A period of `appConfig.retention` as a SQL interval literal. */
export const intervalOf = (period: RetentionKey) => `interval '${appConfig.retention[period]} days'`;

/** SQL condition matching when `column` references no row in `tables` (true if `tables` is empty). */
const referencesNoRowOf = (tables: string[], column: string): string =>
  tables.map((table) => `NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.id = ${column})`).join(' AND ') || 'true';

/** Each channel type's table name. */
export const channelTableByType: Record<string, string> = Object.fromEntries(
  objectEntries(channelTables).map(([channelType, table]) => [channelType, getTableName(table())]),
);

const channelTableNames = Object.values(channelTableByType);

/** Product tables, whose tombstones go `lifecyclePeriods.tombstone` after the delete. */
export const tombstoneTables = Object.values(productTables).map((table) => getTableName(table()));

/** The period each write or statement outside `sweepRules` and `expiryRules` applies; `RetentionConfig` says what each ends. */
export const lifecyclePeriods = {
  tombstone: 'deletedDays',
  unreferenced: 'unusedDays',
  /** The hourly `tenants-removal` job applies this one and `demoTenant`, which sets `expiresAt` at a demo's creation. */
  deletedTenant: 'deletedDays',
  demoTenant: 'demoTenantDays',
  /** Sets `expiresAt` once every volume of a bundle is stored. */
  readyBundle: 'bundleDaysAfterReady',
  quietChannel: 'quietChannelDays',
  archivedChannel: 'archivedChannelDays',
  quietOrganization: 'quietOrganizationDays',
  inactiveAccount: 'inactiveAccountDays',
  inactiveLtiAccount: 'inactiveLtiAccountDays',
} as const satisfies Record<string, RetentionKey>;

/** Copies outside the database, which the deploy engine expires after `appConfig.retention.backupDays`. */
export const copyRules = [
  { what: 'Database backups', period: 'backupDays' },
  { what: 'The backup and dump taken before a database reset or a teardown', period: 'backupDays' },
  { what: 'Earlier versions of uploaded files, from their replacement', period: 'backupDays' },
] as const satisfies { what: string; period: RetentionKey }[];

/** Rows the nightly run deletes, the template's, then the app's. The privacy page states a rule over personal data only through a row of the frontend's `retentionRows`. */
export const sweepRules: SweepRule[] = [
  { table: 'activities', what: 'Activity history', since: 'created_at', period: 'activityDays' },
  { table: 'seen_by', what: 'Seen marks', since: 'created_at', period: 'activityDays' },
  { table: 'notifications', what: 'Notifications', since: 'created_at', period: 'activityDays' },
  { table: 'sessions', what: 'Sessions', since: 'coalesce(revoked_at, expires_at)', period: 'signInRecordDays' },
  { table: 'tokens', what: 'Single-use tokens, such as sign-in links and codes', since: 'expires_at', period: 'signInRecordDays' },
  // Hand-over records have no email address and need no post-expiry response.
  { table: 'tokens', what: 'Hand-over records for another system, such as an LTI launch', since: 'expires_at', where: 'email IS NULL' },
  { table: 'devices', what: 'Known devices, with their push subscription', since: 'last_sign_in_at', period: 'deviceDays' },
  {
    table: 'devices',
    what: `Known devices of a user beyond the ${appConfig.maxDevicesPerUser} last signed in from`,
    where: `(user_id, device_id_hash) IN (SELECT user_id, device_id_hash FROM (SELECT user_id, device_id_hash,
      row_number() OVER (PARTITION BY user_id ORDER BY last_sign_in_at DESC) AS position FROM devices) ranked
      WHERE position > ${appConfig.maxDevicesPerUser})`,
  },
  { table: 'api_keys', what: 'API keys', since: 'coalesce(revoked_at, expires_at)', period: 'signInRecordDays' },
  { table: 'passkey_challenges', what: 'Passkey challenges', since: 'expires_at' },
  { table: 'oidc_payloads', what: 'OAuth server records, such as grants and codes', since: 'expires_at' },
  { table: 'oidc_payloads', what: 'OAuth server records once used', since: 'consumed_at', period: 'signInRecordDays' },
  {
    table: 'submissions',
    what: 'Contact messages, waitlist entries and info requests',
    // An approved waitlist entry admits its address until the entry ages out.
    since: 'coalesce(approved_at, created_at)',
    period: 'submissionDays',
  },
  // A manager's resend extends a pending invitation (`updated_at`); a resend from its invitation link does not.
  // A draft invitation never ages: it goes with its draft channel.
  {
    table: 'invitations',
    what: 'Pending invitations',
    since: 'greatest(status_changed_at, updated_at)',
    period: 'invitationDays',
    where: "status = 'pending'",
  },
  {
    table: 'invitations',
    what: 'Declined invitations',
    since: 'status_changed_at',
    period: 'declinedInvitationHoldDays',
    where: "status = 'declined'",
  },
  // The limiter reads an expired bucket as empty and resets it at its next write: a delete changes no limit.
  { table: 'rate_limits', what: 'Rate limit counters', since: 'expire' },
  // A connection stays pending only during its registration: a leftover pending connection failed to register.
  {
    table: 'connections',
    what: 'LTI connections a registration left pending',
    since: 'created_at',
    period: 'unfinishedDays',
    where: "kind = 'lti' AND status = 'pending'",
  },
  // Deleting the actor is safe: an account whose holder never launched wrote nothing. The import creates it with its identity.
  {
    table: 'actors',
    what: 'Accounts an LTI member import made for someone who never launched',
    since: 'created_at',
    period: 'unusedDays',
    where: `kind = 'user' AND last_sign_in_at IS NULL
      AND id IN (SELECT user_id FROM identities WHERE kind = 'lti' AND last_sign_in_at IS NULL AND connection_id IS NULL)
      AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = actors.id)`,
  },
  // A row stays as long as the activities of the writes it declares would stay.
  {
    table: 'sync_bulk_writes',
    what: 'Bulk writes the activity history leaves out, such as a migration',
    since: 'created_at',
    period: 'activityDays',
  },
  // CDC writes the counters, and nothing else deletes them.
  { table: 'channel_counters', what: 'Counters of a removed channel', where: referencesNoRowOf(channelTableNames, 'channel_counters.channel_id') },
  { table: 'product_counters', what: 'Counters of a removed product', where: referencesNoRowOf(tombstoneTables, 'product_counters.product_id') },
  ...appSweepRules,
];

/**
 * Product rows that become tombstones on a date of their own.
 * A zip is stored before the queue reads its key: volumes start within `bundleStartWindowMs` and pack in hours.
 */
export const expiryRules: ExpiryRule[] = [
  {
    entityType: 'bundle',
    what: `Exports and their zips, which expire ${appConfig.retention[lifecyclePeriods.readyBundle]} days after they are ready`,
    since: 'expires_at',
    where: "status = 'ready'",
  },
  {
    entityType: 'bundle',
    what: 'Exports that never became ready',
    since: 'coalesce(updated_at, created_at)',
    period: 'unfinishedDays',
    where: "status <> 'ready'",
  },
];

/** The table an expiry rule soft-deletes in. */
export const expiryTableOf = ({ entityType }: ExpiryRule) => getTableName(productTables[entityType]());

/** The SQL condition under which a rule takes a row. */
export function agedSql({ since, period, where }: AgedRows): string {
  const age = since && `${since} < ${period ? `now() - ${intervalOf(period)}` : 'now()'}`;
  return [where && `(${where})`, age].filter(Boolean).join(' AND ');
}

/** A host id array column through which an existing host row keeps an embedded row. */
export interface HostReference {
  table: string;
  column: string;
}

/** Owned embedding table, every host column referencing its rows, and the channel types whose homed rows stay unreferenced. */
export interface UnreferencedRule {
  entityType: string;
  table: string;
  hosts: HostReference[];
  keptHomes: readonly string[];
}

export const unreferencedRules = resolveUnreferencedRules();

/** One rule per product type embedded with lifecycle `owned`; throws on a host column its host table lacks. */
function resolveUnreferencedRules(): UnreferencedRule[] {
  const embeddings = appConfig.productEmbeddings;
  const ownedTypes = new Set(embeddings.filter(({ lifecycle }) => lifecycle === 'owned').map(({ embeddedProductType }) => embeddedProductType));

  return [...ownedTypes].map((embeddedType) => ({
    entityType: embeddedType,
    table: getTableName(productTables[embeddedType]()),
    // People upload attachments to these homes directly: there an unreferenced file belongs to the list.
    keptHomes: embeddedType === 'attachment' ? appConfig.attachmentUploadTargets : [],
    hosts: embeddings
      .filter(({ embeddedProductType }) => embeddedProductType === embeddedType)
      .map(({ hostProductType, hostColumn }) => {
        const hostTable = productTables[hostProductType]();
        // Widened to index by the configured column name.
        const columns: Record<string, AnyPgColumn> = getColumns(hostTable);
        const column = columns[hostColumn];
        if (!column) throw new Error(`productEmbeddings: column "${hostColumn}" not found on "${hostProductType}" table`);
        return { table: getTableName(hostTable), column: column.name };
      }),
  }));
}
