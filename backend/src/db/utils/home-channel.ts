// review:unreviewed

import { getColumns, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';

/** SQL twin of the home `productLocationOf` gives a row: both must pick the deepest non-null ancestor, or badges and inbox rows disagree. */
export function homeChannelIdSql(productType: ProductEntityType, table: AnyPgTable): SQL<string> {
  const columns: Partial<Record<string, PgColumn>> = getColumns(table);
  const ancestorColumns = hierarchy
    .getOrderedAncestors(productType)
    .map((ancestor) => columns[appConfig.entityIdColumnKeys[ancestor]])
    .filter((column) => column !== undefined);
  if (ancestorColumns.length === 0) throw new Error(`homeChannelIdSql: ${productType} table carries no ancestor id column`);
  return sql<string>`COALESCE(${sql.join(ancestorColumns, sql`, `)})`;
}
