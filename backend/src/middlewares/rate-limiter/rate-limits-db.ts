// review:unreviewed

import { integer, text, timestamp } from 'drizzle-orm/pg-core';
import { defineTable } from '#/db/utils/define-table';

/** Rate limits for rate-limiter-flexible with RateLimiterDrizzle; the column shape is fixed by the library. */
export const rateLimitsTable = defineTable('rate_limits', {
  key: text('key').primaryKey(),
  points: integer('points').notNull(),
  expire: timestamp('expire'),
});
