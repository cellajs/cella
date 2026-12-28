// review:unreviewed

import { jsonb, uuid } from 'drizzle-orm/pg-core';
import { defineTable } from '#/db/utils/define-table';

/** CDC-maintained counter row per channel: sequence, membership, entity, frontier, last-move and newest activity time values in `counts`. */
export const channelCountersTable = defineTable('channel_counters', {
  /** No foreign key: the row outlives its channel until the retention run, and CDC writes it for any channel type. */
  channelId: uuid().primaryKey(),
  counts: jsonb().$type<Record<string, number>>().notNull().default({}),
});
