// review status:unreviewed

import { type Column, sql } from 'drizzle-orm';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/**
 * Sets a write's own mutation and source ids in `stx`, for a write that stamps no field.
 * Without them, the previous writer's tab takes the change for its own echo.
 */
export const stxWithIds = (col: Column, ids: Pick<StxBase, 'mutationId' | 'sourceId'>) =>
  sql`${col} || jsonb_build_object('mutationId', ${ids.mutationId}::text, 'sourceId', ${ids.sourceId}::text)`;
