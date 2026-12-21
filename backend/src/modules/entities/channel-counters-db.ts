// review:unreviewed

import { jsonb, snakeCase, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';

/** CDC-maintained counter row per channel: sequence, membership, entity, frontier and newest activity time values in `counts`. */
export const channelCountersTable = snakeCase.table('channel_counters', {
  channelKey: varchar({ length: maxLength.id }).primaryKey(),
  counts: jsonb().$type<Record<string, number>>().notNull().default({}),
});
