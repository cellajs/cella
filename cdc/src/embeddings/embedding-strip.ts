// review status:unreviewed

import { and, arrayOverlaps, asc, eq, getColumns, inArray, sql } from 'drizzle-orm';
import type { AnyPgColumn, AnyPgTable } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import { getEntityTable } from '#/tables';
import { cdcDb } from '../lib/db';
import { log } from '../lib/pino';
import type { CdcRowData } from '../types';

interface ResolvedEmbedding {
  embeddedProductType: ProductEntityType;
  hostTable: AnyPgTable;
  hostColumn: AnyPgColumn;
  hostColumnName: string;
  parentColumnName: string;
  parentColumn: AnyPgColumn;
  hostIdColumn: AnyPgColumn;
}

type StripExecutor = Pick<typeof cdcDb, 'transaction'>;

/** Throws at module load on a misconfigured `productEmbeddings` entry. */
function resolveEmbeddings(): ReadonlyMap<ProductEntityType, ResolvedEmbedding[]> {
  const resolved: ResolvedEmbedding[] = [];

  for (const { embeddedProductType, hostProductType, hostColumn: hostColumnName } of appConfig.productEmbeddings) {
    const hostTable = getEntityTable(hostProductType);
    const hostColumns = getColumns(hostTable);
    // Widened for the columns named at runtime: the host column from the config, the parent column from the hierarchy.
    const columns: Record<string, AnyPgColumn> = hostColumns;

    const hostColumn = columns[hostColumnName];
    if (!hostColumn) {
      // A single reference (`ProductEmbedding.hostColumn`) holds no array to strip.
      if (columns[`${hostColumnName}Id`]) continue;
      throw new Error(`productEmbeddings: column "${hostColumnName}" not found on "${hostProductType}" table`);
    }

    // The deepest non-nullable ancestor: a null placement column on the deleted row would skip the strip with no error.
    const nullableAncestors = new Set<string>(hierarchy.getNullableAncestors(embeddedProductType));
    const parentType = hierarchy.getOrderedAncestors(embeddedProductType).find((ancestor) => !nullableAncestors.has(ancestor));
    if (!parentType) throw new Error(`productEmbeddings: "${embeddedProductType}" has no parent channel: the strip requires a scoping column`);

    const parentColumnName = appConfig.entityIdColumnKeys[parentType];
    const parentColumn = columns[parentColumnName];
    if (!parentColumn) throw new Error(`productEmbeddings: column "${parentColumnName}" not found on "${hostProductType}" table`);

    resolved.push({
      embeddedProductType,
      hostTable,
      hostColumn,
      hostColumnName,
      parentColumnName,
      parentColumn,
      hostIdColumn: hostColumns.id,
    });
  }

  return Map.groupBy(resolved, (embedding) => embedding.embeddedProductType);
}

const embeddingsByProduct = resolveEmbeddings();

/** Removes the ids of deleted embedded rows from host arrays, in CDC to keep its row locks off the request path. */
export async function stripEmbeddingReferences(
  embeddedProductType: ProductEntityType,
  changes: { result: { rowData: CdcRowData } }[],
  db: StripExecutor = cdcDb,
): Promise<void> {
  const embeddings = embeddingsByProduct.get(embeddedProductType);
  if (!embeddings || changes.length === 0) return;

  for (const { hostTable, hostColumn, hostColumnName, parentColumnName, parentColumn, hostIdColumn } of embeddings) {
    const references = changes.flatMap(({ result: { rowData } }) => {
      const parentId = rowData[parentColumnName];
      if (typeof parentId === 'string') return [{ parentId, id: rowData.id }];
      log.warn(`stripEmbeddingReferences: missing "${parentColumnName}" for embedded entity`, { id: rowData.id });
      return [];
    });
    const byParent = Map.groupBy(references, (reference) => reference.parentId);

    // Parents in sorted order: two strips never wait for each other's rows in opposite orders.
    for (const parentId of [...byParent.keys()].sort()) {
      const embeddedIds = byParent.get(parentId)?.map((reference) => reference.id) ?? [];
      await db.transaction(async (tx) => {
        // Locked in id order before the strip: two strips over the same hosts take their locks the same way round.
        const hosts = await tx
          .select({ id: hostIdColumn })
          .from(hostTable)
          .where(and(arrayOverlaps(hostColumn, embeddedIds), eq(parentColumn, parentId)))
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
