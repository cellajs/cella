// review:unreviewed

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db, withRlsTx } from '../../data/db';

/** Any UUID: the opener sets it, and these queries read no table. */
const organizationId = '00000000-0000-4000-a000-0000000000a6';

describe('6.2 Pool behavior', () => {
  it('withRlsTx releases connection back to pool even on error', async () => {
    // 50 iterations against the default pool of 10: a leaked connection hangs the loop.
    for (let i = 0; i < 50; i++) {
      try {
        await withRlsTx(organizationId, async (tx) => {
          if (i % 5 === 0) throw new Error('Simulated failure');
          await tx.execute(sql`SELECT 1`);
        });
      } catch {
        // Expected on every 5th iteration.
      }
    }

    await withRlsTx(organizationId, async (tx) => {
      const result = await tx.execute<{ ok: number }>(sql`SELECT 1 AS ok`);
      expect(result.rows[0].ok).toBe(1);
    });
  });

  it('concurrent withRlsTx calls up to pool max', async () => {
    const concurrency = 20; // above the default YJS_DATABASE_POOL_MAX of 10, so calls queue for a connection

    const results = await Promise.all(
      Array.from({ length: concurrency }, (_, i) =>
        withRlsTx(organizationId, async (tx) => {
          const res = await tx.execute<{ idx: number }>(sql`SELECT ${i}::int AS idx`);
          return res.rows[0].idx;
        }),
      ),
    );

    expect(results).toHaveLength(concurrency);
    expect(results.sort((a, b) => a - b)).toEqual(Array.from({ length: concurrency }, (_, i) => i));
  });

  it('must not let the tenant of a transaction outlive it: the same pooled connection answers a later query without it', async () => {
    // `set_config(..., true)` scopes the settings to the transaction; session-wide, they reach the next query.
    const leakId = '00000000-0000-4000-a000-0000000000a7';
    const inside = await withRlsTx(leakId, async (tx) => {
      const res = await tx.execute<{ pid: number; oid: string }>(sql`SELECT pg_backend_pid() AS pid, current_setting('app.organization_id') AS oid`);
      return res.rows[0];
    });
    expect(inside).toMatchObject({ oid: leakId });

    // The pool hands out its most recently released connection first, so this contextless query runs on the same one.
    const after = await db.execute<{ pid: number; oid: string }>(
      sql`SELECT pg_backend_pid() AS pid, current_setting('app.organization_id', true) AS oid`,
    );
    expect(after.rows[0]).toEqual({ pid: inside.pid, oid: '' });
  });
});
