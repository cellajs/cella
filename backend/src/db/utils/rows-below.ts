import { eq, getColumns, or, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';

/**
 * Matches every row homed at or below a channel, at any depth, via `OR(eq(ancestorIdColumn, channelId))` over the
 * row's denormalized ancestor id columns, the organization's included: the organization holds every row of its own
 * and no row of another. Apply as an explicit AND beside the read grants: folded into them, the id would let a grant
 * on a channel in between widen the read past the rows asked for. Undefined for an absent channelId.
 */
export function rowsBelowWhere(table: AnyPgTable, entityType: ProductEntityType, channelId: string | undefined): SQL | undefined {
  if (!channelId) return undefined;

  const columns = getColumns(table) as Record<string, PgColumn | undefined>;
  const matches = hierarchy
    .getOrderedAncestors(entityType)
    .map((ancestor) => columns[appConfig.entityIdColumnKeys[ancestor]])
    .filter((column): column is PgColumn => column !== undefined)
    .map((column) => eq(column, channelId));

  if (matches.length === 0) return undefined;
  return matches.length === 1 ? matches[0] : or(...matches);
}
