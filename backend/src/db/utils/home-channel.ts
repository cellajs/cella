// review:unreviewed

import { getColumns, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { type EntityHierarchy, entityIdColumnKey, entityIdColumnName, hierarchy, type ProductEntityType } from 'shared';

/**
 * A product row's home channel id over the columns of `homeIdSql`, in its order: the numbering trigger's read finds the number index by that expression.
 * @returns The one column of a type with a single possible home, which an index on that column serves, or a `coalesce` of them.
 */
export const homeIdColumn = (productType: ProductEntityType, columns: Record<string, PgColumn>): PgColumn | SQL => {
  const homes = hierarchy.getPossibleHomeChannels(productType).map((type) => columns[entityIdColumnKey(type)]);
  return homes.length === 1 ? homes[0] : sql`coalesce(${sql.join(homes, sql`, `)})`;
};

/** SQL twin of the home `productLocationOf` gives a row: both must pick the deepest non-null ancestor, or badges and inbox rows disagree. */
export const homeIdColumnSql = (productType: ProductEntityType, table: AnyPgTable): SQL<string> =>
  sql<string>`${homeIdColumn(productType, getColumns(table))}`;

/**
 * SQL twin of `hierarchy.resolveHomeId` over the row at `alias`: a product's possible home channels, a channel's every ancestor.
 * @throws Error for a type without an ancestor: it has no home channel.
 */
export const homeIdSql = (entityType: string, alias: string, h: EntityHierarchy = hierarchy): string => {
  // The hierarchy declares which ancestor columns may be null for a product alone.
  const ancestors = h.isProduct(entityType) ? h.getPossibleHomeChannels(entityType) : h.getOrderedAncestors(entityType);
  const columns = ancestors.map((ancestor) => `${alias}.${entityIdColumnName(ancestor)}`);
  if (!columns.length) throw new Error(`Entity type "${entityType}" has no home channel: it has no ancestor`);
  return columns.length === 1 ? columns[0] : `COALESCE(${columns.join(', ')})`;
};
