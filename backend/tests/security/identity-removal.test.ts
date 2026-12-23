// review:unreviewed

import { eq } from 'drizzle-orm';
import { deleteMyEmail, deleteMyIdentity, deleteUserIdentities, getMyAuth } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { emailsTable } from '#/modules/user/emails-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { defaultHeaders } from '../fixtures';
import {
  createSystemAdminUser,
  createTestSession,
  createTestUser,
  emailsTo,
  expectRejection,
  insertPasskey,
  insertTestSession,
  insertTestToken,
  linkIdentity,
  sessionRow,
  sessionsOf,
  waitForEmail,
} from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase } from '../test-utils';

afterEach(async () => await clearDatabase());

/** Someone who got into an account adds an institution identity of their own, which adds its address to the account. */
describe('removing an institution identity and its address', async () => {
  const call = await createAppClient();
  const intruderEmail = 'intruder@elsewhere.example';

  /** The account after the intruder's identity add: a second institution identity, its proven address, a session and an unopened sign-in link. */
  const takenOver = async (email: string) => {
    const user = await createTestUser(email);
    await linkIdentity(user);
    const planted = await linkIdentity(user, { subject: 'intruder-institution-id', email: intruderEmail });
    await db.insert(emailsTable).values({ userId: user.id, email: intruderEmail, provenAt: new Date().toISOString() });
    const intruderSession = await insertTestSession(user, { authMethod: 'magic' });
    await insertTestToken('magic', { id: user.id, email: intruderEmail });
    return { user, planted, intruderSession };
  };
  const identitiesOf = (userId: string) => db.select().from(identitiesTable).where(eq(identitiesTable.userId, userId));
  const addressesOf = async (userId: string) => (await db.select().from(emailsTable).where(eq(emailsTable.userId, userId))).map(({ email }) => email);
  const emailTypesTo = (email: string) => emailsTo(email).map(({ statics }) => statics.type);

  it('must not leave a way in through an institution account or an address the account holder removed', async () => {
    const { user, planted, intruderSession } = await takenOver('holder@security-test.com');
    const own = await insertTestSession(user, { steppedUpVia: 'passkey' });
    const headers = { ...defaultHeaders, Cookie: own.cookie };

    // The account page gets the address the identity added.
    // No response check: tests/setup.ts adds `surfconext`, which the SDK of an app whose config has none does not list.
    const auth = dataOf(await call(getMyAuth, { headers, responseValidator: undefined }));
    const [address] = auth.secondaryEmails;
    expect(address).toMatchObject({ email: intruderEmail });

    expect((await call(deleteMyIdentity, { path: { identityId: planted.id }, headers })).response.status).toBe(204);
    expect((await identitiesOf(user.id)).map(({ subject }) => subject)).toEqual(['institution-user-id']);
    // The session the identity gave ends, the holder's own stays.
    expect((await sessionRow(intruderSession.id)).revocationReason).toBe('other_session');
    expect((await sessionRow(own.id)).revokedAt).toBeNull();

    expect((await call(deleteMyEmail, { path: { emailId: address.id }, headers })).response.status).toBe(204);
    expect(await addressesOf(user.id)).toEqual([user.email]);
    // A sign-in link already emailed to the address goes with it.
    expect(await db.select().from(tokensTable).where(eq(tokensTable.email, intruderEmail))).toHaveLength(0);
    await waitForEmail(() => expect(emailTypesTo(user.email)).toEqual(expect.arrayContaining(['identity-removed', 'email-removed'])));
  });

  it('must not remove the primary address, what another account holds, or anything without a recent proof', async () => {
    const { user } = await takenOver('holder@security-test.com');
    const other = await createTestUser('other@security-test.com');
    const othersIdentity = await linkIdentity(other, { subject: 'other-institution-id' });
    const [primary] = await db.select().from(emailsTable).where(eq(emailsTable.email, user.email));
    const [othersAddress] = await db.select().from(emailsTable).where(eq(emailsTable.email, other.email));
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user, { steppedUpVia: 'passkey' }) };

    for (const emailId of [primary.id, othersAddress.id]) {
      expect((await call(deleteMyEmail, { path: { emailId }, headers })).response.status).toBe(204);
    }
    expect((await call(deleteMyIdentity, { path: { identityId: othersIdentity.id }, headers })).response.status).toBe(204);

    expect(await addressesOf(user.id)).toEqual(expect.arrayContaining([user.email, intruderEmail]));
    expect(await addressesOf(other.id)).toEqual([other.email]);
    expect(await identitiesOf(other.id)).toHaveLength(1);
    // Nothing was removed, so no session ended.
    expect((await sessionsOf(user.id)).every(({ revokedAt }) => revokedAt === null)).toBe(true);

    // A session copied long after its sign-in removes nothing.
    const [identity] = await identitiesOf(user.id);
    const stale = { ...defaultHeaders, Cookie: await createTestSession(user, { authMethod: 'magic', ageMs: 60 * 60 * 1000 }) };
    await expectRejection(await call(deleteMyIdentity, { path: { identityId: identity.id }, headers: stale }), 403, 'step_up_required');
    expect(await identitiesOf(user.id)).toHaveLength(2);
  });

  it('lets a system administrator remove every institution identity and added address of a taken-over account', async () => {
    const { user } = await takenOver('holder@security-test.com');
    const admin = await createSystemAdminUser('recovery-admin@security-test.com');
    await insertPasskey(admin);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin, { steppedUpVia: 'passkey' }) };

    const { data, response } = await call(deleteUserIdentities, { path: { userId: user.id }, headers });

    expect(response.status).toBe(200);
    expect(data).toEqual({ identities: 2, emails: 1 });
    expect(await identitiesOf(user.id)).toHaveLength(0);
    expect(await addressesOf(user.id)).toEqual([user.email]);
    expect((await sessionsOf(user.id)).map(({ revocationReason }) => revocationReason)).toEqual(['admin_revoke']);
    await waitForEmail(() =>
      expect(emailTypesTo(user.email)).toEqual(expect.arrayContaining(['admin-identities-removed', 'admin-sessions-revoked'])),
    );
  });
});
