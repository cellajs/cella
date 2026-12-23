// review:unreviewed

import { testDatabaseUrl } from 'shared/testing/test-db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectTimeoutMs, createPgConnection, type DB } from '#/db/create-connection';
import { TenantConnectionsBusyError, withTenantConnection } from '#/db/tenant-connections';

/** A pool of four database connections that sends no query: a tenant's part of it is three. */
const fourConnectionPool = () => createPgConnection(testDatabaseUrl, { max: 4 });

/** Tenant A's part of the pool, held by three transactions that run until the test ends them. */
const holdPart = (db: DB) => {
  const held = [0, 1, 2].map(() => Promise.withResolvers<void>());
  const running = held.map(({ promise }) => withTenantConnection(db, 'tenant-a', () => promise));
  return { held, running };
};

/** One tenant's users must not hold every database connection of a pool. */
describe('a tenant at its part of the pool', () => {
  afterEach(() => vi.useRealTimers());

  it('waits while another tenant runs at once, and runs when one of its own ends, by a throw too', async () => {
    const db = fourConnectionPool();
    const { held, running } = holdPart(db);
    const started: string[] = [];

    const waiting = withTenantConnection(db, 'tenant-a', async () => {
      started.push('a');
    });
    await withTenantConnection(db, 'tenant-b', async () => {
      started.push('b');
    });
    expect(started).toEqual(['b']);

    held[0].reject(new Error('rolled back'));
    await expect(running[0]).rejects.toThrow('rolled back');
    await waiting;
    expect(started).toEqual(['b', 'a']);

    for (const { resolve } of held) resolve();
    await Promise.allSettled(running);
  });

  it('rejects a waiter past the connect deadline, and the rejected waiter takes no place', async () => {
    vi.useFakeTimers();
    const db = fourConnectionPool();
    const { held, running } = holdPart(db);

    const late = withTenantConnection(db, 'tenant-a', async () => 'ran');
    const rejected = expect(late).rejects.toBeInstanceOf(TenantConnectionsBusyError);
    await vi.advanceTimersByTimeAsync(connectTimeoutMs);
    await rejected;

    held[0].resolve();
    await running[0];
    const next = vi.fn(async () => 'next');
    const answered = withTenantConnection(db, 'tenant-a', next);
    await vi.advanceTimersByTimeAsync(0);
    expect(next).toHaveBeenCalled();
    expect(await answered).toBe('next');

    for (const { resolve } of held) resolve();
    await Promise.all(running);
  });
});
