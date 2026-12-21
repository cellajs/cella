// review:unreviewed

import { sql } from 'drizzle-orm';
import { integer, type PgColumn, uniqueIndex } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import { homeChannelId } from '#/db/utils/home-channel';

/** Number in the home channel; 0 until `assign_product_number()` sets it, and always 0 for an unnumbered type. */
export const numberColumn = { number: integer().notNull().default(0) };

/** Numbers are unique per home channel, except 0, which unnumbered rows share. */
export const homeNumberIndex = (tableName: string, table: { number: PgColumn } & Record<string, PgColumn>, entityType: ProductEntityType) =>
  uniqueIndex(`${tableName}_home_number_unique`).on(homeChannelId(entityType, table), table.number).where(sql`${table.number} > 0`);
