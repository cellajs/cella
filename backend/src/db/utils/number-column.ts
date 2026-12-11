// review status:unreviewed

import { type SQL, sql } from 'drizzle-orm';
import { integer, type PgColumn, uniqueIndex } from 'drizzle-orm/pg-core';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';

/** Number in the home channel; 0 until `assign_product_number()` sets it, and always 0 for an unnumbered type. */
export const numberColumn = { number: integer().notNull().default(0) };

/** Home channel id, matching the numbering trigger: the COALESCE of the ancestors when the deepest is nullable. */
const homeChannelId = (table: object, entityType: ProductEntityType): PgColumn | SQL => {
  const columns = table as Record<string, PgColumn>;
  const [deepest, ...outer] = hierarchy.getOrderedAncestors(entityType).map((type) => columns[appConfig.entityIdColumnKeys[type]]);
  return deepest.notNull || !outer.length ? deepest : sql`coalesce(${sql.join([deepest, ...outer], sql`, `)})`;
};

/** Numbers are unique per home channel, except 0, which unnumbered rows share. */
export const homeNumberIndex = (tableName: string, table: { number: PgColumn }, entityType: ProductEntityType) =>
  uniqueIndex(`${tableName}_home_number_unique`).on(homeChannelId(table, entityType), table.number).where(sql`${table.number} > 0`);
