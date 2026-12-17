// review:unreviewed

import {
  agedSql,
  expiryRules,
  expiryTableOf,
  type HostReference,
  intervalOf,
  sweepRules,
  tombstonePeriod,
  tombstoneTables,
  type UnreferencedRule,
  unreferencedPeriod,
  unreferencedRules,
} from '#/db/retention-rules';
import { storageColumnsOf } from '#/db/storage-columns';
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
 * The nightly run's statements in order, each repeated until it touches no row: owned embeddings no host names, expired
 * rows, tombstones, then the sweeps. A cap rule ranks the rows anew in each batch and still keeps the newest.
 */
export const retentionBatches: string[] = [
  ...unreferencedRules.map(unreferencedBatchSql),
  ...expiryRules.map(expiryBatchSql),
  ...tombstoneTables.map(tombstoneBatchSql),
  ...sweepRules.map(sweepBatchSql),
];
