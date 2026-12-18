// review:unreviewed

import { type SQL, sql } from 'drizzle-orm';
import { integer, type PgColumn, uniqueIndex } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';

/** Number in the home channel; 0 until `assign_product_number()` sets it, and always 0 for an unnumbered type. */
export const numberColumn = { number: integer().notNull().default(0) };

/** Home channel id as `hierarchy.homeIdSql` writes it: the numbering trigger's read finds this index by that text. */
const homeChannelId = (table: Record<string, PgColumn>, entityType: ProductEntityType): PgColumn | SQL => {
  const columns = hierarchy.possibleHomeChannels(entityType).map((type) => table[appConfig.entityIdColumnKeys[type]]);
  return columns.length === 1 ? columns[0] : sql`coalesce(${sql.join(columns, sql`, `)})`;
};

/** Numbers are unique per home channel, except 0, which unnumbered rows share. */
export const homeNumberIndex = (tableName: string, table: { number: PgColumn } & Record<string, PgColumn>, entityType: ProductEntityType) =>
  uniqueIndex(`${tableName}_home_number_unique`).on(homeChannelId(table, entityType), table.number).where(sql`${table.number} > 0`);
