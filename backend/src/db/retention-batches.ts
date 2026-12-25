// review:unreviewed

import { appConfig, type EntityHierarchy, entityIdColumnName, hierarchy } from 'shared';
import { objectEntries } from 'shared/utils/object-keys';
import {
  agedSql,
  channelTableByType,
  expiryRules,
  expiryTableOf,
  type HostReference,
  intervalOf,
  lifecyclePeriods,
  sweepRules,
  tombstoneTables,
  type UnreferencedRule,
  unreferencedRules,
} from '#/db/retention-rules';
import { literal } from '#/db/sql-objects';
import { storageColumnsOf } from '#/db/storage-columns';
import { activityAtKeySql } from '#/modules/entities/counter-keys';
import type { ExpiryRule, SweepRule } from '#/tables';

/** Rows one statement touches at most: each statement commits on its own, which keeps the transactions CDC reads small. */
const batchSize = 1000;

/** SQL condition matching when no existing row of `table` references embedded row `e` in its organization. */
const notNamedBy = ({ table, column }: HostReference): string =>
  `AND NOT EXISTS (SELECT 1 FROM ${table} h, unnest(h.${column}) AS named(id)
          WHERE h.deleted_at IS NULL AND h.organization_id = e.organization_id AND named.id = e.id)`;

/**
 * Soft-deletes one batch of unreferenced owned embeddings past the unused-items period, except rows homed at a kept home.
 * Assigns new `stx` ids to prevent the last writer's tab from treating the delete as an echo.
 */
export const unreferencedBatchSql = ({ entityType, table, hosts, keptHomes }: UnreferencedRule, h: EntityHierarchy = hierarchy): string => {
  const homeId = h.homeIdSql(entityType, 'e');
  if (!homeId) throw new Error(`Owned embedding "${entityType}" has no home channel`);
  return `UPDATE ${table} t
    SET deleted_at = now(), deleted_by = NULL, updated_at = now(), updated_by = NULL,
        stx = t.stx || jsonb_build_object('mutationId', gen_random_uuid()::text, 'sourceId', 'retention')
    WHERE t.deleted_at IS NULL AND t.id IN (
      SELECT e.id FROM ${table} e
      WHERE e.deleted_at IS NULL AND e.created_at < now() - ${intervalOf(lifecyclePeriods.unreferenced.period)}
        ${hosts.map(notNamedBy).join('\n        ')}
        ${keptHomes.map((home) => `AND ${homeId} IS DISTINCT FROM e.${entityIdColumnName(home)}`).join('\n        ')}
      LIMIT ${batchSize}
    )`;
};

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
      RETURNING t.id, t.organization_id, ${storage.map((column) => `t.${column}`).join(', ')}
    )
    INSERT INTO public.deleted_storage (entity_type, entity_id, organization_id, storage)
    SELECT ${literal(rule.entityType)}, id, organization_id, jsonb_build_object(${storage.map((column) => `${literal(column)}, ${column}`).join(', ')})
    FROM expired`;
};

/** Deletes one batch of a product table's tombstones past the deleted-items period. */
const tombstoneBatchSql = (table: string): string => `DELETE FROM ${table} t USING (
      SELECT d.ctid FROM ${table} d
      WHERE d.deleted_at < now() - ${intervalOf(lifecyclePeriods.tombstone.period)}
      LIMIT ${batchSize}
    ) due WHERE t.ctid = due.ctid`;

/** Deletes one batch of a sweep rule's aged rows; the inner select keeps the table's own name, which a condition may use. */
const sweepBatchSql = (rule: SweepRule): string => `DELETE FROM public.${rule.table} t USING (
      SELECT ctid FROM public.${rule.table}
      WHERE ${agedSql(rule)}
      LIMIT ${batchSize}
    ) due WHERE t.ctid = due.ctid`;

/**
 * The condition under which channel row `row` changed within `after`: a write of the row, a member who joined it, an
 * invitation to it, or a product created or edited at home in it. Its counters hold those product moments, which no
 * delete and no recount move.
 * @param lastWrite - The SQL of the moment the row was last written.
 */
const changedSql = (row: string, lastWrite: string, after: string): string => `(${lastWrite} >= now() - ${after}
        OR EXISTS (SELECT 1 FROM memberships m WHERE m.channel_id = ${row}.id AND m.created_at >= now() - ${after})
        OR EXISTS (SELECT 1 FROM invitations i WHERE i.channel_id = ${row}.id AND i.created_at >= now() - ${after})
        OR EXISTS (SELECT 1 FROM channel_counters k, jsonb_each_text(k.counts) AS activity(key, at)
          WHERE k.channel_id = ${row}.id AND ${activityAtKeySql('activity.key')}
            AND activity.at::numeric >= extract(epoch FROM now() - ${after}) * 1000))`;

/**
 * The condition under which nothing changed in or below channel row `c` within `after`.
 * A channel below it that this job archived counts from its creation: its last write is that archive, by no writer.
 * @param tables - Each channel type's table name; a test passes those of a fixture hierarchy.
 */
const quietChannelSql = (channelType: string, after: string, tables = channelTableByType, h: EntityHierarchy = hierarchy): string => {
  const lastWriteBelow = 'CASE WHEN b.archived AND b.updated_by IS NULL THEN b.created_at ELSE coalesce(b.updated_at, b.created_at) END';
  const below = h
    .getOrderedDescendants(channelType)
    .filter(h.isChannel)
    .map(
      (type) => `NOT EXISTS (SELECT 1 FROM ${tables[type]} b WHERE b.${entityIdColumnName(channelType)} = c.id
        AND ${changedSql('b', lastWriteBelow, after)})`,
    );
  return [`NOT ${changedSql('c', 'coalesce(c.updated_at, c.created_at)', after)}`, ...below].join('\n      AND ');
};

/**
 * Archives one batch of a channel type's rows that were quiet for `quietChannelDays`, in a tenant that was active as
 * long; `expires_at` is when `deleteExpiredChannels` deletes each. A channel inside an archived one stays open: its
 * ancestor closes it already.
 */
export const quietChannelBatchSql = (channelType: string, tables = channelTableByType, h: EntityHierarchy = hierarchy): string => {
  const table = tables[channelType];
  const quiet = intervalOf(lifecyclePeriods.quietChannel.period);
  const insideOpenChannels = h
    .getOrderedAncestors(channelType)
    .map((type) => `AND NOT EXISTS (SELECT 1 FROM ${tables[type]} a WHERE a.id = c.${entityIdColumnName(type)} AND a.archived)`);
  return `UPDATE ${table} t
    SET archived = true, expires_at = now() + ${intervalOf(lifecyclePeriods.archivedChannel.period)}, updated_at = now(), updated_by = NULL
    WHERE NOT t.archived AND t.id IN (
      SELECT c.id FROM ${table} c
      WHERE NOT c.archived
      AND EXISTS (SELECT 1 FROM tenants x WHERE x.id = c.organization_id AND x.status = 'active' AND x.status_changed_at < now() - ${quiet})
      AND ${quietChannelSql(channelType, quiet, tables, h)}
      ${insideOpenChannels.join('\n      ')}
      LIMIT ${batchSize}
    )`;
};

/** Tenant kinds whose people's active days are recorded: only such a tenant is known to be unused. */
const countedTenantKinds = objectEntries(appConfig.tenantKinds)
  .filter(([, kind]) => kind.counted)
  .map(([name]) => literal(name));

/**
 * Selects the active tenants with no end of their own whose organization was quiet for `quietOrganizationDays`: no
 * person was active in it and nothing changed in or below it. A write of the tenant, as a restore is, counts as a change.
 */
export const quietTenantsSql = (tables = channelTableByType, h: EntityHierarchy = hierarchy): string => {
  const after = intervalOf(lifecyclePeriods.quietOrganization.period);
  return `SELECT t.id FROM tenants t JOIN ${tables.organization} c ON c.id = t.id
    WHERE t.status = 'active' AND t.expires_at IS NULL AND coalesce(t.updated_at, t.created_at) < now() - ${after}
      AND t.kind = ANY (ARRAY[${countedTenantKinds.join(', ')}]::text[])
      AND NOT EXISTS (SELECT 1 FROM active_days d WHERE d.organization_id = c.id AND d.last_day >= (now() - ${after})::date)
      AND ${quietChannelSql('organization', after, tables, h)}`;
};

/** Channel types below the organization, a parent before its children. */
export const channelTypesBelowOrganization = hierarchy.getOrderedDescendants('organization').filter(hierarchy.isChannel);

/** Channel types below the organization the job archives when quiet: a type nothing sits below shows no sign of use. */
export const quietChannelTypes = channelTypesBelowOrganization.filter((channelType) => hierarchy.getChildren(channelType).length > 0);

/**
 * Nightly retention statements in execution order (each repeated until 0 rows affected):
 * unreferenced owned embeddings, expired rows, tombstones, sweeps, then quiet channels parent-first.
 */
export const retentionBatches: string[] = [
  ...unreferencedRules.map((rule) => unreferencedBatchSql(rule)),
  ...expiryRules.map(expiryBatchSql),
  ...tombstoneTables.map(tombstoneBatchSql),
  ...sweepRules.map(sweepBatchSql),
  ...quietChannelTypes.map((channelType) => quietChannelBatchSql(channelType)),
];
