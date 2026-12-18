// review:unreviewed

import { type EntityHierarchy, entityIdColumnName, hierarchy } from 'shared';
import {
  agedSql,
  channelPeriods,
  channelTableByType,
  expiryRules,
  expiryTableOf,
  type HostReference,
  intervalOf,
  quietOrganizationPeriod,
  sweepRules,
  tombstonePeriod,
  tombstoneTables,
  type UnreferencedRule,
  unreferencedPeriod,
  unreferencedRules,
} from '#/db/retention-rules';
import { storageColumnsOf } from '#/db/storage-columns';
import { activityAtKeySql } from '#/modules/entities/counter-keys';
import type { ExpiryRule, SweepRule } from '#/tables';

/** Rows one statement touches at most: each statement commits on its own, which keeps the transactions CDC reads small. */
const batchSize = 1000;

/** The condition under which no existing row of one host names the embedded row `e`, in its organization. */
const notNamedBy = ({ table, column, isArray }: HostReference): string =>
  isArray
    ? `AND NOT EXISTS (SELECT 1 FROM ${table} h, unnest(h.${column}) AS named(id)
          WHERE h.deleted_at IS NULL AND h.organization_id = e.organization_id AND named.id = e.id)`
    : `AND NOT EXISTS (SELECT 1 FROM ${table} h
          WHERE h.deleted_at IS NULL AND h.organization_id = e.organization_id AND h.${column} = e.id)`;

/**
 * Soft-deletes one batch of an owned embedding's rows that no existing host names, past the unreferenced-items period.
 * The tombstone takes new `stx` ids: with the last writer's ids, that writer's tab would take the delete for an echo.
 */
export const unreferencedBatchSql = ({ table, hosts }: UnreferencedRule): string => `UPDATE ${table} t
    SET deleted_at = now(), deleted_by = NULL, updated_at = now(), updated_by = NULL,
        stx = t.stx || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'retention')
    WHERE t.deleted_at IS NULL AND t.id IN (
      SELECT e.id FROM ${table} e
      WHERE e.deleted_at IS NULL AND e.created_at < now() - ${intervalOf(unreferencedPeriod.period)}
        ${hosts.map(notNamedBy).join('\n        ')}
      LIMIT ${batchSize}
    )`;

/** Soft-deletes one batch an expiry rule ages out and queues its files: a soft delete fires no delete trigger. */
export const expiryBatchSql = (rule: ExpiryRule): string => {
  const table = expiryTableOf(rule);
  const storage = storageColumnsOf(table);
  const update = `UPDATE ${table} t
      SET deleted_at = now(), deleted_by = NULL, updated_at = now(), updated_by = NULL,
          stx = t.stx || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'retention')
      FROM (
        SELECT d.ctid FROM ${table} d
        WHERE d.deleted_at IS NULL AND (${rule.aged({ after: intervalOf(rule.period) })})
        LIMIT ${batchSize}
      ) due
      WHERE t.ctid = due.ctid`;
  if (storage.length === 0) return update;
  return `WITH expired AS (
      ${update}
      RETURNING t.id, t.tenant_id, t.organization_id, ${storage.map((column) => `t.${column}`).join(', ')}
    )
    INSERT INTO public.deleted_storage (entity_type, entity_id, tenant_id, organization_id, storage)
    SELECT '${rule.entityType}', id, tenant_id, organization_id, jsonb_build_object(${storage.map((column) => `'${column}', ${column}`).join(', ')})
    FROM expired`;
};

/** Deletes one batch of a product table's tombstones past the deleted-items period. */
const tombstoneBatchSql = (table: string): string => `DELETE FROM ${table} t USING (
      SELECT d.ctid FROM ${table} d
      WHERE d.deleted_at < now() - ${intervalOf(tombstonePeriod.period)}
      LIMIT ${batchSize}
    ) due WHERE t.ctid = due.ctid`;

/** Deletes one batch of a sweep rule's aged rows; the inner select keeps the table's own name, which a condition may use. */
const sweepBatchSql = (rule: SweepRule): string => `DELETE FROM public.${rule.table} t USING (
      SELECT ctid FROM public.${rule.table}
      WHERE ${agedSql(rule)}
      LIMIT ${batchSize}
    ) due WHERE t.ctid = due.ctid`;

/**
 * The condition under which channel row `row` changed within `after`: a write of the row, a member who joined it, or a
 * product created or edited at home in it. Its counters hold those product moments, which no delete and no recount move.
 * @param lastWrite - The SQL of the moment the row was last written.
 */
const changedSql = (row: string, lastWrite: string, after: string): string => `(${lastWrite} >= now() - ${after}
        OR EXISTS (SELECT 1 FROM memberships m WHERE m.channel_id = ${row}.id AND m.created_at >= now() - ${after})
        OR EXISTS (SELECT 1 FROM channel_counters k, jsonb_each_text(k.counts) AS activity(key, at)
          WHERE k.channel_key = ${row}.id::text AND ${activityAtKeySql('activity.key')}
            AND activity.at::numeric >= extract(epoch FROM now() - ${after}) * 1000))`;

/**
 * The condition under which nothing changed in or below channel row `c` within `after`.
 * An archived channel below it counts from its creation: its last write is its archive, which this job makes too.
 * @param tables - Each channel type's table name; a test passes those of a fixture hierarchy.
 */
const quietChannelSql = (channelType: string, after: string, tables = channelTableByType, h: EntityHierarchy = hierarchy): string => {
  const below = h
    .getOrderedDescendants(channelType)
    .filter(h.isChannel)
    .map(
      (type) => `NOT EXISTS (SELECT 1 FROM ${tables[type]} b WHERE b.${entityIdColumnName(channelType)} = c.id
        AND ${changedSql('b', 'CASE WHEN b.archived THEN b.created_at ELSE coalesce(b.updated_at, b.created_at) END', after)})`,
    );
  return [`NOT ${changedSql('c', 'coalesce(c.updated_at, c.created_at)', after)}`, ...below].join('\n      AND ');
};

/**
 * Archives one batch of a channel type's rows that were quiet for `quietChannelDays`; `expires_at` is when
 * `removeExpiredChannels` removes each. A channel inside an archived one stays open: its ancestor closes it already.
 */
export const quietChannelBatchSql = (channelType: string, tables = channelTableByType, h: EntityHierarchy = hierarchy): string => {
  const table = tables[channelType];
  const insideOpenChannels = h
    .getOrderedAncestors(channelType)
    .map((type) => `AND NOT EXISTS (SELECT 1 FROM ${tables[type]} a WHERE a.id = c.${entityIdColumnName(type)} AND a.archived)`);
  return `UPDATE ${table} t
    SET archived = true, expires_at = now() + ${intervalOf(channelPeriods.archived.period)}, updated_at = now(), updated_by = NULL
    FROM (
      SELECT c.ctid FROM ${table} c
      WHERE NOT c.archived
      AND ${quietChannelSql(channelType, intervalOf(channelPeriods.quiet.period), tables, h)}
      ${insideOpenChannels.join('\n      ')}
      LIMIT ${batchSize}
    ) due
    WHERE t.ctid = due.ctid AND NOT t.archived`;
};

/**
 * Selects the active tenants with no end of their own whose organization was quiet for `quietOrganizationDays`: no
 * person was active in it and nothing changed in or below it. A write of the tenant, as a restore is, counts as a change.
 */
export const quietTenantsSql = (tables = channelTableByType, h: EntityHierarchy = hierarchy): string => {
  const after = intervalOf(quietOrganizationPeriod.period);
  return `SELECT t.id FROM tenants t JOIN ${tables.organization} c ON c.tenant_id = t.id
    WHERE t.status = 'active' AND t.expires_at IS NULL AND coalesce(t.updated_at, t.created_at) < now() - ${after}
      AND NOT EXISTS (SELECT 1 FROM active_days d WHERE d.organization_id = c.id AND d.last_day >= (now() - ${after})::date)
      AND ${quietChannelSql('organization', after, tables, h)}`;
};

/** Channel types below the organization, a parent before its children. */
export const channelTypesBelowOrganization = hierarchy.getOrderedDescendants('organization').filter(hierarchy.isChannel);

/**
 * The nightly run's statements in order, each repeated until it touches no row: quiet channels, a parent before its
 * children, owned embeddings no host names, expired rows, tombstones, then the sweeps. A cap rule ranks the rows anew in
 * each batch and still keeps the newest.
 */
export const retentionBatches: string[] = [
  ...channelTypesBelowOrganization.map((channelType) => quietChannelBatchSql(channelType)),
  ...unreferencedRules.map(unreferencedBatchSql),
  ...expiryRules.map(expiryBatchSql),
  ...tombstoneTables.map(tombstoneBatchSql),
  ...sweepRules.map(sweepBatchSql),
];
