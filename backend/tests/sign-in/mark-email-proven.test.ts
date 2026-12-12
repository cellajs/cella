// review status:unreviewed

import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { emailsTable } from '#/modules/user/emails-db';
import { addProvenEmail, markEmailProven } from '#/modules/user/operations/email-proof';
import { createTestUser } from '../helpers';
import { clearDatabase } from '../test-utils';

afterEach(async () => await clearDatabase());

const emailRow = async (email: string) => {
  const [row] = await db.select().from(emailsTable).where(eq(emailsTable.email, email));
  return row;
};

describe('markEmailProven', () => {
  it('stamps every proof but keeps the first verification time', async () => {
    const user = await createTestUser('twice@example.com');
    await markEmailProven({ var: { db } }, { userId: user.id, email: user.email, via: 'magic' });
    const first = await emailRow(user.email);

    await new Promise((resolve) => setTimeout(resolve, 5));
    await markEmailProven({ var: { db } }, { userId: user.id, email: user.email, via: 'surfconext' });
    const second = await emailRow(user.email);

    expect(second.provenAt).toBe(first.provenAt);
    expect(second.lastProvenVia).toBe('surfconext');
    expect(second.lastProvenAt).not.toBe(first.lastProvenAt);
  });

  it('keeps the original verification time when already verified', async () => {
    const user = await createTestUser('verified@example.com');
    const before = await emailRow(user.email);

    expect(await markEmailProven({ var: { db } }, { userId: user.id, email: user.email, via: 'magic' })).toBe(true);

    expect((await emailRow(user.email)).provenAt).toBe(before.provenAt);
  });

  it('reports an address the account does not hold instead of passing silently', async () => {
    const user = await createTestUser('owner@example.com');
    const other = await createTestUser('other@example.com');

    expect(await markEmailProven({ var: { db } }, { userId: user.id, email: 'nobody@example.com', via: 'magic' })).toBe(false);
    // Another account's address is never touched.
    expect(await markEmailProven({ var: { db } }, { userId: user.id, email: other.email, via: 'magic' })).toBe(false);
    expect((await emailRow(other.email)).lastProvenVia).toBeNull();
  });
});

describe('addProvenEmail', () => {
  it('adds a proven inbox to the account as a verified, stamped row', async () => {
    const user = await createTestUser('owner@example.com');

    await addProvenEmail({ var: { db } }, { userId: user.id, email: 'work@example.com', via: 'surfconext' });

    const row = await emailRow('work@example.com');
    expect(row).toMatchObject({ userId: user.id, lastProvenVia: 'surfconext' });
    expect(row.lastProvenAt).toBe(row.provenAt);
  });

  it("refreshes the stamps when the address is already the account's", async () => {
    const user = await createTestUser('owner@example.com');
    const before = await emailRow(user.email);

    await addProvenEmail({ var: { db } }, { userId: user.id, email: user.email, via: 'surfconext' });

    const after = await emailRow(user.email);
    expect(after.id).toBe(before.id);
    expect(after.provenAt).toBe(before.provenAt);
    expect(after.lastProvenVia).toBe('surfconext');
  });

  it('never moves an address held by another account', async () => {
    const owner = await createTestUser('owner@example.com');
    const other = await createTestUser('other@example.com');

    await expect(addProvenEmail({ var: { db } }, { userId: other.id, email: owner.email, via: 'surfconext' })).rejects.toMatchObject({
      status: 409,
      type: 'oauth_conflict',
    });
    expect((await emailRow(owner.email)).userId).toBe(owner.id);
  });
});
