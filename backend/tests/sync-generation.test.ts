// review:unreviewed

import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { baseDb, getSeedDb } from '#/db/db';
import { catchUpMyStreamOp } from '#/modules/entities/operations/catch-up-my-stream';

const seedDb = getSeedDb();
// A stand-in for the guards' context: a user in no organization, on the API's connection.
const ctx = { var: { db: baseDb, memberships: [], actor: { kind: 'user', bindings: [] } } } as unknown as UserContext;

/** Every catchup response carries the generation of the sync counters: a client that holds another generation refetches. */
describe('catchup: the generation of the sync counters', () => {
  afterAll(async () => {
    await seedDb.execute(sql`DELETE FROM sync_state`);
  });

  it('returns 1 on a database whose sync counters CDC never had to rebuild', async () => {
    await seedDb.execute(sql`DELETE FROM sync_state`);

    expect(await catchUpMyStreamOp(ctx, {})).toMatchObject({ organizations: {}, generation: 1 });
  });

  it('returns the generation CDC wrote, read with the API role', async () => {
    // CDC writes the row; the API role only reads it.
    await seedDb.execute(sql`INSERT INTO sync_state (id, generation) VALUES ('sync', 7) ON CONFLICT (id) DO UPDATE SET generation = 7`);

    expect((await catchUpMyStreamOp(ctx, {})).generation).toBe(7);
  });
});
