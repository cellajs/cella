// review:unreviewed

import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { baseDb, getSeedDb } from '#/db/db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { findOrganizationIdsRebuiltAfter } from '#/modules/entities/entities-queries';
import { catchUpMyStreamOp } from '#/modules/entities/operations/catch-up-my-stream';

const seedDb = getSeedDb();
// Counter rows have no foreign key: no organization needs to exist.
const [rebuilt, rebuiltBefore, neverRebuilt, withoutRow] = [1, 2, 3, 4].map((n) => `01990000-0000-7000-8000-00000000000${n}`);
const bindings = [rebuilt, rebuiltBefore, neverRebuilt, withoutRow].map((organizationId) => ({ organizationId }));
// A stand-in for the guards' context: a user in each organization, on the API's connection.
const ctx = { var: { db: baseDb, memberships: [], actor: { kind: 'user', bindings } } } as unknown as UserContext;

/** CDC writes the number of a rebuild on the counter row of each organization it covered; the API reads it with its own role. */
describe('the generation of an organization', () => {
  beforeAll(async () => {
    await seedDb.insert(channelCountersTable).values([
      { channelId: rebuilt, counts: { sequence: 3, generation: 2_000_000_007 } },
      { channelId: rebuiltBefore, counts: { sequence: 3, generation: 2_000_000_004 } },
      { channelId: neverRebuilt, counts: { sequence: 3 } },
    ]);
  });

  afterAll(async () => {
    await seedDb.delete(channelCountersTable).where(inArray(channelCountersTable.channelId, [rebuilt, rebuiltBefore, neverRebuilt]));
  });

  it('is in its entry of a catchup, by which the client starts that organization over; 0 for one CDC never rebuilt', async () => {
    const { organizations } = await catchUpMyStreamOp(ctx, {});

    expect(Object.entries(organizations).map(([id, { generation }]) => [id, generation])).toEqual([
      [rebuilt, 2_000_000_007],
      [rebuiltBefore, 2_000_000_004],
      [neverRebuilt, 0],
      [withoutRow, 0],
    ]);
  });

  it('decides whose streams end when CDC reports a higher number: the organizations above the held one', async () => {
    const above = (generation: number) => findOrganizationIdsRebuiltAfter({ var: { db: baseDb } }, generation);

    expect(await above(2_000_000_004)).toEqual([rebuilt]);
    expect(await above(2_000_000_007)).toEqual([]);
  });
});
