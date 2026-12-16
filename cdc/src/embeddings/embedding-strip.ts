// review:unreviewed

import { and, arrayOverlaps, asc, eq, getColumns, inArray, sql } from 'drizzle-orm';
import type { AnyPgColumn, AnyPgTable } from 'drizzle-orm/pg-core';
import { appConfig, type ProductEntityType } from 'shared';
import { getEntityTable } from '#/tables';
import { cdcDb } from '../lib/db';
import type { PendingChange } from '../types';
import { organizationOf } from '../utils/plan-flush-deltas';

interface ResolvedEmbedding {
  embeddedProductType: ProductEntityType;
  hostTable: AnyPgTable;
  hostColumn: AnyPgColumn;
  hostColumnName: string;
  organizationIdColumn: AnyPgColumn;
  hostIdColumn: AnyPgColumn;
}

type StripExecutor = Pick<typeof cdcDb, 'transaction'>;

/** Throws at module load on a misconfigured `productEmbeddings` entry. */
function resolveEmbeddings(): ReadonlyMap<ProductEntityType, ResolvedEmbedding[]> {
  const resolved: ResolvedEmbedding[] = [];

  for (const { embeddedProductType, hostProductType, hostColumn: hostColumnName } of appConfig.productEmbeddings) {
    const hostTable = getEntityTable(hostProductType);
    const hostColumns = getColumns(hostTable);
    // Widened for the host column, which the config names.
    const columns: Record<string, AnyPgColumn> = hostColumns;

    const hostColumn = columns[hostColumnName];
    if (!hostColumn) {
      // A single reference (`ProductEmbedding.hostColumn`) holds no array to strip.
      if (columns[`${hostColumnName}Id`]) continue;
      throw new Error(`productEmbeddings: column "${hostColumnName}" not found on "${hostProductType}" table`);
    }

    resolved.push({
      embeddedProductType,
      hostTable,
      hostColumn,
      hostColumnName,
      organizationIdColumn: hostColumns.organizationId,
      hostIdColumn: hostColumns.id,
    });
  }

  return Map.groupBy(resolved, (embedding) => embedding.embeddedProductType);
}

const embeddingsByProduct = resolveEmbeddings();

/** Removes the ids of deleted embedded rows from host arrays, in CDC to keep its row locks off the request path. */
export async function stripEmbeddingReferences(
  embeddedProductType: ProductEntityType,
  changes: Pick<PendingChange, 'result'>[],
  db: StripExecutor = cdcDb,
): Promise<void> {
  const embeddings = embeddingsByProduct.get(embeddedProductType);
  if (!embeddings || changes.length === 0) return;

  // A host may name any embedded row of its organization, whatever channel either sits in.
  const byOrganization = Map.groupBy(changes, organizationOf);

  for (const { hostTable, hostColumn, hostColumnName, organizationIdColumn, hostIdColumn } of embeddings) {
    // In sorted order: two strips never wait for each other's rows in opposite orders.
    for (const [organizationId, deletes] of [...byOrganization].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const embeddedIds = deletes.map(({ result: { rowData } }) => rowData.id);
      await db.transaction(async (tx) => {
        // Locked in id order before the strip: two strips over the same hosts take their locks the same way round.
        const hosts = await tx
          .select({ id: hostIdColumn })
          .from(hostTable)
          .where(and(arrayOverlaps(hostColumn, embeddedIds), eq(organizationIdColumn, organizationId)))
          .orderBy(asc(hostIdColumn))
          .for('no key update');
        if (hosts.length === 0) return;

        await tx
          .update(hostTable)
          .set({
            [hostColumnName]: sql`(
            SELECT coalesce(array_agg(elem), '{}')
            FROM unnest(${hostColumn}) AS elem
            WHERE elem NOT IN ${embeddedIds}
          )`,
          })
          .where(
            inArray(
              hostIdColumn,
              hosts.map((host) => host.id),
            ),
          );
      });
    }
  }
}

const embeddingColumnsByHost = new Map<string, Set<string>>();
for (const { hostProductType, hostColumn } of appConfig.productEmbeddings) {
  embeddingColumnsByHost.set(hostProductType, (embeddingColumnsByHost.get(hostProductType) ?? new Set<string>()).add(hostColumn));
}

/** True for a strip's own update: embedding columns only, and no `updatedAt`, which every other write moves. */
export function isReferenceStripWrite(hostProductType: string, changedFields: string[]): boolean {
  const columns = embeddingColumnsByHost.get(hostProductType);
  if (!columns || changedFields.length === 0 || changedFields.includes('updatedAt')) return false;
  return changedFields.every((field) => columns.has(field));
}
