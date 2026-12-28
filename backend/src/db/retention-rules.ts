// review:unreviewed

import { getColumns, getTableName } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import type { RetentionAnchor, RetentionKey } from 'shared/retention-schedule';
import { objectEntries } from 'shared/utils/object-keys';
import { channelTables } from '#/db/channel-tables.gen';
import { productTables } from '#/db/product-tables.gen';
import { appSweepRules } from '#/db/tables.app';
import type { ExpiryRule, SweepRule } from '#/tables';

interface PeriodOf {
  period: RetentionKey;
  anchor: RetentionAnchor;
}

/** A period of `appConfig.retention` as a SQL interval literal; 0 days for none. */
export const intervalOf = (period: RetentionKey | null) => `interval '${period ? appConfig.retention[period] : 0} days'`;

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

/** The period and the anchor of each rule that is no entry of `sweepRules` or `expiryRules`; `RetentionConfig` says what each ends. */
export const lifecyclePeriods = {
  tombstone: { period: 'deletedDays', anchor: 'delete' },
  unreferenced: { period: 'unusedDays', anchor: 'creation' },
  /** The hourly `tenants-removal` job applies this one and `demoTenant`, which sets `expiresAt` at a demo's creation. */
  deletedTenant: { period: 'deletedDays', anchor: 'delete' },
  demoTenant: { period: 'demoTenantDays', anchor: 'creation' },
  quietChannel: { period: 'quietChannelDays', anchor: 'lastChange' },
  archivedChannel: { period: 'archivedChannelDays', anchor: 'archive' },
  quietOrganization: { period: 'quietOrganizationDays', anchor: 'lastActivity' },
  inactiveAccount: { period: 'inactiveAccountDays', anchor: 'lastSeen' },
} as const satisfies Record<string, PeriodOf>;

/** Copies outside the database, which the deploy engine expires after `appConfig.retention.backupDays`. */
export const copyRules = [
  { what: 'Database backups', period: 'backupDays', anchor: 'creation' },
  { what: 'The backup and dump taken before a database reset or a teardown', period: 'backupDays', anchor: 'creation' },
  { what: 'Earlier versions of uploaded files', period: 'backupDays', anchor: 'replacement' },
] as const satisfies (PeriodOf & { what: string })[];

/** Rows the nightly run deletes, the template's, then the app's. The privacy page states a rule over personal data only through a row of the frontend's `retentionRows`. */
export const sweepRules: SweepRule[] = [
  { table: 'activities', what: 'Activity history', period: 'activityDays', anchor: 'creation', aged: ({ after }) => `created_at < now() - ${after}` },
  { table: 'seen_by', what: 'Seen marks', period: 'activityDays', anchor: 'creation', aged: ({ after }) => `created_at < now() - ${after}` },
  { table: 'notifications', what: 'Notifications', period: 'activityDays', anchor: 'creation', aged: ({ after }) => `created_at < now() - ${after}` },
  {
    table: 'sessions',
    what: 'Sessions',
    period: 'signInRecordDays',
    anchor: 'end',
    aged: ({ after }) => `coalesce(revoked_at, expires_at) < now() - ${after}`,
  },
  {
    table: 'tokens',
    what: 'Single-use tokens, such as sign-in links and codes',
    period: 'signInRecordDays',
    anchor: 'expiry',
    aged: ({ after }) => `expires_at < now() - ${after}`,
  },
  // Hand-over records have no email address and need no post-expiry response.
  {
    table: 'tokens',
    what: 'Hand-over records for another system, such as an LTI launch',
    period: null,
    anchor: 'expiry',
    aged: () => 'expires_at < now() AND email IS NULL',
  },
  {
    table: 'devices',
    what: 'Known devices, with their push subscription',
    period: 'deviceDays',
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
    period: 'signInRecordDays',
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
    period: 'signInRecordDays',
    anchor: 'use',
    aged: ({ after }) => `consumed_at < now() - ${after}`,
  },
  {
    table: 'submissions',
    what: 'Contact messages, waitlist entries and info requests',
    period: 'submissionDays',
    // An approval is the last change of a waitlist entry, which admits its address until the entry ages out.
    anchor: 'lastChange',
    aged: ({ after }) => `coalesce(approved_at, created_at) < now() - ${after}`,
  },
  // A manager's resend extends a pending invitation (`updated_at`); a resend from its invitation link does not.
  // A draft invitation never ages: it goes with its draft channel.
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
    anchor: 'decline',
    aged: ({ after }) => `status = 'declined' AND status_changed_at < now() - ${after}`,
  },
  // The limiter reads an expired bucket as empty and resets it at its next write: a delete changes no limit.
  {
    table: 'rate_limits',
    what: 'Rate limit counters',
    period: null,
    anchor: 'windowEnd',
    aged: () => 'expire < now()',
  },
  // A connection stays pending only during its registration: a leftover pending connection failed to register.
  {
    table: 'connections',
    what: 'LTI connections a registration left pending',
    period: 'unfinishedDays',
    anchor: 'creation',
    aged: ({ after }) => `kind = 'lti' AND status = 'pending' AND created_at < now() - ${after}`,
  },
  // Deleting the actor is safe: an account whose holder never launched wrote nothing.
  {
    table: 'actors',
    what: 'Accounts an LTI member import made for someone who never launched',
    period: 'unusedDays',
    anchor: 'creation',
    aged: ({ after }) => `kind = 'user' AND last_sign_in_at IS NULL
      AND id IN (SELECT user_id FROM identities WHERE kind = 'lti' AND last_sign_in_at IS NULL AND connection_id IS NULL
        AND created_at < now() - ${after})
      AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = actors.id)`,
  },
  // A row stays as long as the activities of the writes it declares would stay.
  {
    table: 'sync_bulk_writes',
    what: 'Bulk writes the activity history leaves out, such as a migration',
    period: 'activityDays',
    anchor: 'creation',
    aged: ({ after }) => `created_at < now() - ${after}`,
  },
  // CDC writes the counters, and nothing else deletes them.
  {
    table: 'channel_counters',
    what: 'Counters of a removed channel',
    period: null,
    anchor: 'removal',
    aged: () => referencesNoRowOf(channelTableNames, 'channel_counters.channel_id'),
  },
  {
    table: 'product_counters',
    what: 'Counters of a removed product',
    period: null,
    anchor: 'removal',
    aged: () => referencesNoRowOf(tombstoneTables, 'product_counters.product_id'),
  },
  ...appSweepRules,
];

/**
 * Product rows that become tombstones on a date of their own.
 * A zip is stored before the queue reads its key: volumes start within `bundleStartWindowMs` and pack in hours.
 */
export const expiryRules: ExpiryRule[] = [
  {
    entityType: 'bundle',
    what: 'Exports and their zips',
    period: 'bundleDaysAfterReady',
    anchor: 'completion',
    aged: () => `status = 'ready' AND expires_at < now()`,
  },
  {
    entityType: 'bundle',
    what: 'Exports that never became ready',
    period: 'unfinishedDays',
    anchor: 'lastChange',
    aged: ({ after }) => `status <> 'ready' AND coalesce(updated_at, created_at) < now() - ${after}`,
  },
];

/** The table an expiry rule soft-deletes in. */
export const expiryTableOf = ({ entityType }: ExpiryRule) => getTableName(productTables[entityType]());

/** Renders a sweep rule's SQL condition from its configured period and cap. */
export const agedSql = ({ period, cap, aged }: SweepRule): string => aged({ after: intervalOf(period), cap: cap ? appConfig[cap] : 0 });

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

export const unreferencedRules = resolveUnreferencedRules();
