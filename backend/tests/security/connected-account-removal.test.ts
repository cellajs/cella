// review status:unreviewed

import { eq } from 'drizzle-orm';
import { getMyAuth, type MeAuth, removeMyEmail, removeMyIdentity, removeUserIdentities } from 'sdk';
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
  expectRefusal,
  insertPasskey,
  insertTestSession,
  insertTestToken,
  linkIdentity,
  sessionRow,
  sessionsOf,
  waitForEmail,
} from '../helpers';
import { createAppClient } from '../test-client';
import { clearDatabase } from '../test-utils';

afterEach(async () => await clearDatabase());

/** Someone who got into an account connects a provider account of their own, which adds its address to the account. */
describe('removing a connected account and its address', async () => {
  const call = await createAppClient();
  const intruderEmail = 'intruder@elsewhere.example';

  /** The account after the intruder's connect: a second GitHub identity, its proven address, a session and an unopened sign-in link. */
  const takenOver = async (email: string) => {
    const user = await createTestUser(email);
    await linkIdentity(user);
    const planted = await linkIdentity(user, { subject: 'intruder-github-id', email: intruderEmail });
    await db.insert(emailsTable).values({ userId: user.id, email: intruderEmail, provenAt: new Date().toISOString() });
    const intruderSession = await insertTestSession(user, { authMethod: 'github' });
    await insertTestToken('magic', { id: user.id, email: intruderEmail });
    return { user, planted, intruderSession };
  };
  const identitiesOf = (userId: string) => db.select().from(identitiesTable).where(eq(identitiesTable.userId, userId));
  const addressesOf = async (userId: string) => (await db.select().from(emailsTable).where(eq(emailsTable.userId, userId))).map(({ email }) => email);
  const emailTypesTo = (email: string) => emailsTo(email).map(({ statics }) => statics.type);

  it('must not leave a way in through a provider account or an address the account holder removed', async () => {
    const { user, planted, intruderSession } = await takenOver('holder@security-test.com');
    const own = await insertTestSession(user, { steppedUpVia: 'passkey' });
    const headers = { ...defaultHeaders, Cookie: own.cookie };

    // The account page gets both identities of the one provider, and the address the connect added.
    const auth = (await call(getMyAuth, { headers })).data as MeAuth;
    expect(auth.oauthIdentities.map(({ email }) => email)).toEqual(expect.arrayContaining([user.email, intruderEmail]));
    const [address] = auth.secondaryEmails;
    expect(address).toMatchObject({ email: intruderEmail });

    expect((await call(removeMyIdentity, { path: { identityId: planted.id }, headers })).response.status).toBe(204);
    expect((await identitiesOf(user.id)).map(({ subject }) => subject)).toEqual(['github-user-id']);
    // The session the connect gave ends, the holder's own stays.
    expect((await sessionRow(intruderSession.id)).revocationReason).toBe('other_session');
    expect((await sessionRow(own.id)).revokedAt).toBeNull();

    expect((await call(removeMyEmail, { path: { emailId: address.id }, headers })).response.status).toBe(204);
    expect(await addressesOf(user.id)).toEqual([user.email]);
    // A sign-in link already emailed to the address goes with it.
    expect(await db.select().from(tokensTable).where(eq(tokensTable.email, intruderEmail))).toHaveLength(0);
    await waitForEmail(() => expect(emailTypesTo(user.email)).toEqual(expect.arrayContaining(['provider-disconnected', 'email-removed'])));
  });

  it('must not remove the primary address, what another account holds, or anything without a recent proof', async () => {
    const { user } = await takenOver('holder@security-test.com');
    const other = await createTestUser('other@security-test.com');
    const othersIdentity = await linkIdentity(other, { subject: 'other-github-id' });
    const [primary] = await db.select().from(emailsTable).where(eq(emailsTable.email, user.email));
    const [othersAddress] = await db.select().from(emailsTable).where(eq(emailsTable.email, other.email));
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user, { steppedUpVia: 'passkey' }) };

    for (const emailId of [primary.id, othersAddress.id]) {
      expect((await call(removeMyEmail, { path: { emailId }, headers })).response.status).toBe(204);
    }
    expect((await call(removeMyIdentity, { path: { identityId: othersIdentity.id }, headers })).response.status).toBe(204);

    expect(await addressesOf(user.id)).toEqual(expect.arrayContaining([user.email, intruderEmail]));
    expect(await addressesOf(other.id)).toEqual([other.email]);
    expect(await identitiesOf(other.id)).toHaveLength(1);
    // Nothing was removed, so no session ended.
    expect((await sessionsOf(user.id)).every(({ revokedAt }) => revokedAt === null)).toBe(true);

    // A session copied long after its sign-in removes nothing.
    const [identity] = await identitiesOf(user.id);
    const stale = { ...defaultHeaders, Cookie: await createTestSession(user, { authMethod: 'magic', ageMs: 60 * 60 * 1000 }) };
    await expectRefusal(await call(removeMyIdentity, { path: { identityId: identity.id }, headers: stale }), 403, 'step_up_required');
    expect(await identitiesOf(user.id)).toHaveLength(2);
  });

  it('lets a system administrator remove every connected account and added address of a taken-over account', async () => {
    const { user } = await takenOver('holder@security-test.com');
    const admin = await createSystemAdminUser('recovery-admin@security-test.com');
    await insertPasskey(admin);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin, { steppedUpVia: 'passkey' }) };

    const { data, response } = await call(removeUserIdentities, { path: { userId: user.id }, headers });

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
