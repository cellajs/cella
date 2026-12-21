// review:unreviewed

import { sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';

/**
 * Takes the advisory lock named `key` until the transaction ends: a second caller with the same key waits its turn.
 * Run it as the first statement that depends on it, so that the reads after it start from a snapshot taken under the lock.
 */
export const takeAdvisoryLock = async (txCtx: DbContext, key: string): Promise<void> => {
  await txCtx.var.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
};
