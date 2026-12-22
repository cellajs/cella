// review:unreviewed

import { jsonb, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';

/** CDC-maintained counter row per channel: sequence, membership, entity, frontier and newest activity time values in `counts`. */
export const channelCountersTable = defineTable('channel_counters', {
  channelKey: varchar({ length: maxLength.id }).primaryKey(),
  counts: jsonb().$type<Record<string, number>>().notNull().default({}),
});
