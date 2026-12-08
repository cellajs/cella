import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { baseDb, getSeedDb } from '#/db/db';
import { streamCatchupOp } from '#/modules/entities/operations/stream-catchup';

const seedDb = getSeedDb();
// A stand-in for the guards' context: a user in no organization, on the API's connection.
const ctx = { var: { db: baseDb, memberships: [], actor: { kind: 'user', bindings: [] } } } as unknown as UserContext;

/** The generation of the sync books travels with every catchup answer: a client that holds another one refetches. */
describe('catchup: the generation of the sync books', () => {
  afterAll(async () => {
    await seedDb.execute(sql`DELETE FROM sync_state`);
  });

  it('answers 1 on a database whose books the worker never had to rebuild', async () => {
    await seedDb.execute(sql`DELETE FROM sync_state`);

    expect(await streamCatchupOp(ctx, {})).toMatchObject({ organizations: {}, generation: 1 });
  });

  it('answers the generation the worker wrote, read with the API role', async () => {
    // The CDC worker owns the row; the API only reads it.
    await seedDb.execute(sql`INSERT INTO sync_state (id, generation) VALUES ('sync', 7) ON CONFLICT (id) DO UPDATE SET generation = 7`);

    expect((await streamCatchupOp(ctx, {})).generation).toBe(7);
  });
});
