// review status:unreviewed

import { eq, getColumns, or, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';

/**
 * Matches every row at or below a channel or the organization, at any depth.
 * Keep it a separate AND: folded into the read grants, it lets a grant on a channel in between widen the read.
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
