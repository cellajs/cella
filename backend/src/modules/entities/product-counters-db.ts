// review:unreviewed

import { integer, uuid } from 'drizzle-orm/pg-core';
import { defineTable } from '#/db/utils/define-table';

/** Unique viewers per product: a mark-seen adds one at a user's first view, and a seed recounts from `seen_by`. */
export const productCountersTable = defineTable('product_counters', {
  productId: uuid().notNull().primaryKey(),
  viewCount: integer().notNull().default(0),
});
