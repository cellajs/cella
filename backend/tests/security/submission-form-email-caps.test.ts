// review:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { defaultHeaders } from '../fixtures';
import { createTestUser, emailsTo, waitForEmail } from '../helpers';
import { clearDatabase } from '../test-utils';

afterEach(async () => await clearDatabase());

/** Anyone may type anyone's address into the public submission form: each send is an email the attacker aims. */
describe('Submission form email caps', async () => {
  const { baseApp: app } = await import('#/routes');

  const submit = async (email: string, kind: 'contact' | 'waitlist', message: string | null) =>
    (await app.request('/submissions', { method: 'POST', headers: defaultHeaders, body: JSON.stringify({ email, kind, message }) })).status;

  it('must not email one address more than once a day through the submission form', async () => {
    const victim = `submission-victim-${nanoid(8)}@security-test.com`.toLowerCase();
    const account = await createTestUser(`submission-holder-${nanoid(8)}@security-test.com`.toLowerCase());

    expect([await submit(victim, 'contact', 'Hi'), await submit(victim, 'contact', 'Hi'), await submit(victim, 'waitlist', null)]).toEqual([
      204, 204, 204,
    ]);
    // A waitlist entry gets its response before it is stored.
    await vi.waitFor(async () =>
      expect(await db.select({ kind: submissionsTable.kind }).from(submissionsTable).where(eq(submissionsTable.email, victim))).toHaveLength(3),
    );
    expect(emailsTo(victim)).toHaveLength(1);

    // A waitlist entry with an account's address emails the address once, about its existing account.
    expect([await submit(account.email, 'waitlist', null), await submit(account.email, 'waitlist', null)]).toEqual([204, 204]);
    await waitForEmail(() => expect(emailsTo(account.email)).toHaveLength(1));
  });
});
