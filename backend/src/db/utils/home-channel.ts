// review:unreviewed

import { getColumns, type SQL, sql } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';

/**
 * A product row's home channel id over the columns of `hierarchy.homeIdSql`, in its order: the numbering trigger's read finds the number index by that expression.
 * @returns The one column of a type with a single possible home, which an index on that column serves, or a `coalesce` of them.
 */
export const homeChannelId = (productType: ProductEntityType, columns: Record<string, PgColumn>): PgColumn | SQL => {
  const homes = hierarchy.possibleHomeChannels(productType).map((type) => columns[appConfig.entityIdColumnKeys[type]]);
  return homes.length === 1 ? homes[0] : sql`coalesce(${sql.join(homes, sql`, `)})`;
};

/** SQL twin of the home `productLocationOf` gives a row: both must pick the deepest non-null ancestor, or badges and inbox rows disagree. */
export const homeChannelIdSql = (productType: ProductEntityType, table: AnyPgTable): SQL<string> =>
  sql<string>`${homeChannelId(productType, getColumns(table))}`;
