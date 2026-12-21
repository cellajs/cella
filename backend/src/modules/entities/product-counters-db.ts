// review:unreviewed

import { integer, snakeCase, uuid } from 'drizzle-orm/pg-core';

/** Unique viewers per product: a mark-seen adds one at a user's first view, and a seed recounts from `seen_by`. */
export const productCountersTable = snakeCase.table('product_counters', {
  productId: uuid().notNull().primaryKey(),
  viewCount: integer().notNull().default(0),
});
