// review:unreviewed

import { isPool } from 'shared/telemetry/pool-metrics';
import { testDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, describe, expect, it } from 'vitest';
import { createPgConnection } from '#/db/create-connection';

/** Pins the node-postgres behavior `DriverClient`'s deadline relies on: `end()` destroys a busy client's socket. */
describe('a pool client ended while its statement runs', () => {
  const db = createPgConnection(testDatabaseUrl, { max: 1 });
  const pool = db.$client;
  afterAll(() => (isPool(pool) ? pool.end() : undefined));

  it('fails the statement and the rollback queued behind it at once', async () => {
    if (!isPool(pool)) throw new Error('the test needs a pg pool');
    const client = await pool.connect();
    client.on('error', () => undefined);
    const outcome = (error: Error) => error.message;
    const active = client.query('select pg_sleep(10)').then(() => 'answered', outcome);
    const queued = client.query('rollback').then(() => 'answered', outcome);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const endedAt = Date.now();
    await client.end();
    expect(await active).toMatch(/^Connection terminated/);
    expect(await queued).toMatch(/^Connection terminated/);
    expect(Date.now() - endedAt).toBeLessThan(2_000);
    client.release(true);
  });
});
