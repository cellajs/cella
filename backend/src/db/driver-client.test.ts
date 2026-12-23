// review:unreviewed

import { testDatabaseUrl } from 'shared/testing/test-db';
import { describe, expect, it } from 'vitest';
import { DriverClient } from '#/db/driver-client';

/** A server that never responds stands in as one whose statement outlasts the client's deadline. */
describe('a statement with no response past the client deadline', () => {
  it('fails at the deadline, with the rollback queued behind it, and leaves the client unusable', async () => {
    const client = new DriverClient({ connectionString: testDatabaseUrl, clientDeadlineMs: 300 });
    client.on('error', () => undefined);
    await client.connect();
    const outcome = (error: Error) => error.message;
    const startedAt = Date.now();
    const active = client.query('select pg_sleep(10)').then(() => 'resolved', outcome);
    const queued = client.query('rollback').then(() => 'resolved', outcome);
    expect(await active).toMatch(/^Connection terminated/);
    expect(await queued).toMatch(/^Connection terminated/);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    // pg-pool drops a client in this state at release.
    await expect(client.query('select 1')).rejects.toThrow(/not queryable/);
  });

  it('leaves a statement that returns in time alone', async () => {
    const client = new DriverClient({ connectionString: testDatabaseUrl, clientDeadlineMs: 300 });
    await client.connect();
    expect((await client.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await client.query('select 2 as two')).rows).toEqual([{ two: 2 }]);
    await client.end();
  });
});
