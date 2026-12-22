// review:unreviewed

import { eq } from 'drizzle-orm';
import { batchDeleteUsers, deleteMe, revokeMySessions, signOut, toggleMfa } from 'sdk';
import { appConfig } from 'shared';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { authCookieName } from '#/modules/auth/core/general/helpers/cookie';
import type { SignInContext } from '#/modules/auth/core/sessions/helpers/sign-in-context';
import { createSession } from '#/modules/auth/core/sessions/operations/create-session';
import { usersTable } from '#/modules/user/user-db';
import { adminRole, memberRole, overrideConfig } from '../fixtures';
import {
  authCookie,
  createOrganizationAdminUser,
  createSystemAdminUser,
  createTestOrganization,
  createTestUser,
  createTotpUser,
  expectRefusal,
  insertPasskey,
  sessionRow,
} from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, passkeyChallenge, passkeySignIn } from './helpers';
import {
  asSession,
  cancelOpenStreams,
  expectClosedWith,
  expectReleased,
  expectSignedOut,
  expectStillOpen,
  insertSession,
  insertSteppedUpSession,
  openStream,
  openUnreadStream,
  sessionSetBy,
  warmSession,
} from './session-helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp'] });

afterEach(async () => {
  await cancelOpenStreams();
  await clearSecurityTestData();
});

/**
 * Every way a session ends must drop the session's auth cache entry and close its SSE stream.
 * Each test warms the cache first: only then does a 401 afterwards prove the cached entry was dropped.
 */
describe('Ending a session closes its stream and its cached entry', async () => {
  const call = await createAppClient();

  it('must not keep a signed-out session active via its open stream or the auth cache', async () => {
    const user = await createTestUser('sign-out@security-test.com');
    const [ending, other] = [await insertSession(user), await insertSession(user)];
    await warmSession(ending);
    await warmSession(other);
    const [endingStream, otherStream] = [await openStream(user.id, ending), await openStream(user.id, other)];

    expect((await call(signOut, { headers: ending.headers })).response.status).toBe(204);

    await expectClosedWith(endingStream, 'unauthorized');
    await expectSignedOut(ending.cookie, 'session_revoked');
    expect(await sessionRow(ending.id)).toMatchObject({ revocationReason: 'sign_out', revokedBy: user.id });

    expectStillOpen(user.id, otherStream);
    await warmSession(other);
  });

  it('must not keep a session revoked from another device active via its open stream or the auth cache', async () => {
    const user = await createTestUser('revoke-other@security-test.com');
    const [current, revoked] = [await insertSession(user), await insertSession(user)];
    await warmSession(current);
    await warmSession(revoked);
    const [currentStream, revokedStream] = [await openStream(user.id, current), await openStream(user.id, revoked)];

    const { response } = await call(revokeMySessions, { body: { ids: [revoked.id] }, headers: current.headers });
    expect(response.status).toBe(200);

    await expectClosedWith(revokedStream, 'unauthorized');
    await expectSignedOut(revoked.cookie, 'session_revoked');
    expect(await sessionRow(revoked.id)).toMatchObject({ revocationReason: 'other_session', revokedBy: user.id });

    expectStillOpen(user.id, currentStream);
    await warmSession(current);
  });

  it("must not keep an ended session's stream open via another stream of the user that stopped reading", async () => {
    const user = await createTestUser('stalled-sibling@security-test.com');
    const [current, stalled, other] = [await insertSession(user), await insertSession(user), await insertSession(user)];
    // Opened first: the session ending reaches this stalled stream before the others.
    const stalledStream = await openUnreadStream(user.id, stalled);
    const otherStream = await openStream(user.id, other);
    const currentStream = await openStream(user.id, current);

    const { response } = await call(revokeMySessions, { body: { ids: [stalled.id, other.id] }, headers: current.headers });
    expect(response.status).toBe(200);

    await expectClosedWith(otherStream, 'unauthorized');
    await expectReleased(user.id, stalledStream);
    expectStillOpen(user.id, currentStream);
  });

  it('must not keep pre-MFA sessions active via their open streams or the auth cache once MFA is on', async () => {
    const user = await createTotpUser('mfa-on@security-test.com');
    await db.update(usersTable).set({ mfaRequired: false }).where(eq(usersTable.id, user.id));
    const passkey = await insertPasskey(user);

    const current = await insertSteppedUpSession(user);
    const otherRegular = await insertSession(user);
    // A passkey sign-in proves a second factor: enabling MFA keeps this session, as it keeps an MFA completion.
    const issued = await passkeyChallenge('authentication');
    const passkeySession = await sessionSetBy((await passkeySignIn(passkey.assert(issued.challenge), issued.cookie)).response);
    for (const session of [current, otherRegular, passkeySession]) await warmSession(session);
    const currentStream = await openStream(user.id, current);
    const otherStream = await openStream(user.id, otherRegular);
    const passkeyStream = await openStream(user.id, passkeySession);

    const { response } = await call(toggleMfa, { body: { mfaRequired: true }, headers: current.headers });
    expect(response.status).toBe(200);
    // One Set-Cookie per cookie name (RFC 6265bis 4.1.1): the new session's cookie replaces the old one.
    expect(response.headers.getSetCookie().filter((line) => line.startsWith(`${authCookieName('session')}=`))).toHaveLength(1);

    // This browser carries on with the mfa session the response set: the client reconnects on `session_replaced`.
    await expectClosedWith(currentStream, 'session_replaced');
    await expectClosedWith(otherStream, 'unauthorized');
    await expectSignedOut(current.cookie, 'session_revoked');
    await expectSignedOut(otherRegular.cookie, 'session_revoked');
    expect(await sessionRow(current.id)).toMatchObject({ revocationReason: 'replaced', revokedBy: user.id });
    expect(await sessionRow(otherRegular.id)).toMatchObject({ revocationReason: 'mfa_enabled', revokedBy: user.id });

    await warmSession(await sessionSetBy(response));
    expectStillOpen(user.id, passkeyStream);
    await warmSession(passkeySession);
  });

  describe('sign-in housekeeping', () => {
    const sessionCap = 2;
    let restoreCap = () => {};
    beforeAll(() => {
      restoreCap = overrideConfig(appConfig, { maxSessionsPerUser: sessionCap });
    });
    afterAll(() => restoreCap());

    const browser = (deviceId: string): SignInContext => ({
      rawIp: null,
      regionCode: null,
      asn: null,
      asnName: null,
      device: { name: null, type: 'desktop', os: 'macOS', osVersion: null, browser: 'Firefox' },
      deviceId,
    });

    const signIn = async (user: { id: string }, deviceId: string) => {
      const { sessionId, sessionSecret } = await createSession(user, browser(deviceId), 'passkey');
      return asSession(sessionId, authCookie('session', sessionSecret, 7 * 24 * 60 * 60));
    };

    it('must not keep a session evicted by the session cap active via its open stream or the auth cache', async () => {
      const user = await createTestUser('cap@security-test.com');
      const oldest = await insertSession(user, { ageMs: 120_000 });
      const newer = await insertSession(user, { ageMs: 60_000 });
      await warmSession(oldest);
      await warmSession(newer);
      const [oldestStream, newerStream] = [await openStream(user.id, oldest), await openStream(user.id, newer)];

      const newest = await signIn(user, nanoid(24));

      await expectClosedWith(oldestStream, 'unauthorized');
      await expectSignedOut(oldest.cookie, 'session_revoked');
      expect(await sessionRow(oldest.id)).toMatchObject({ revocationReason: 'session_cap', revokedBy: null });

      expectStillOpen(user.id, newerStream);
      await warmSession(newer);
      await warmSession(newest);
    });

    it('must not keep a session replaced in the same browser active via its open stream or the auth cache', async () => {
      const user = await createTestUser('replace@security-test.com');
      const deviceId = nanoid(24);
      const earlier = await signIn(user, deviceId);
      const elsewhere = await signIn(user, nanoid(24));
      await warmSession(earlier);
      await warmSession(elsewhere);
      const [earlierStream, elsewhereStream] = [await openStream(user.id, earlier), await openStream(user.id, elsewhere)];

      const later = await signIn(user, deviceId);

      // The browser now holds the later session, so the client reconnects with it.
      await expectClosedWith(earlierStream, 'session_replaced');
      await expectSignedOut(earlier.cookie, 'session_revoked');
      expect(await sessionRow(earlier.id)).toMatchObject({ revocationReason: 'replaced', revokedBy: null });

      expectStillOpen(user.id, elsewhereStream);
      await warmSession(elsewhere);
      await warmSession(later);
    });

    it("must not keep another account's session active once a same-site passkey sign-in in its browser overwrites its cookie", async () => {
      const walkedAway = await createTestUser('walked-away@security-test.com');
      const next = await createTestUser('next-at-browser@security-test.com');
      const passkey = await insertPasskey(next);
      const left = await insertSession(walkedAway);
      await warmSession(left);

      // A same-site passkey sign-in by the next person at a shared computer carries the first account's cookie.
      const issued = await passkeyChallenge('authentication');
      const { response } = await passkeySignIn(passkey.assert(issued.challenge), `${left.cookie}; ${issued.cookie}`);
      expect(response.status).toBe(204);

      await expectSignedOut(left.cookie, 'session_revoked');
      expect(await sessionRow(left.id)).toMatchObject({ revocationReason: 'replaced', revokedBy: null });
      await warmSession(await sessionSetBy(response));
    });
  });

  it('must not keep a deleted account active via its open streams or the auth cache', async () => {
    const user = await createTestUser('delete-me@security-test.com');
    const bystander = await createTestUser('bystander@security-test.com');
    const [current, other] = [await insertSession(user), await insertSession(user)];
    const bystanderSession = await insertSession(bystander);
    for (const session of [current, other, bystanderSession]) await warmSession(session);
    const currentStream = await openStream(user.id, current);
    const otherStream = await openStream(user.id, other);
    const bystanderStream = await openStream(bystander.id, bystanderSession);

    expect((await call(deleteMe, { headers: current.headers })).response.status).toBe(204);

    await expectClosedWith(currentStream, 'unauthorized');
    await expectClosedWith(otherStream, 'unauthorized');
    await expectSignedOut(current.cookie, 'no_session');
    await expectSignedOut(other.cookie, 'no_session');

    expectStillOpen(bystander.id, bystanderStream);
    await warmSession(bystanderSession);
  });

  it('keeps the sessions of an account whose deletion was refused (positive control)', async () => {
    const org = await createTestOrganization();
    // The only admin of an organization: deleting the account is refused.
    const soleAdmin = await createOrganizationAdminUser('sole-admin@security-test.com', org.id, adminRole, org.tenantId);
    await createOrganizationAdminUser('sole-admin-member@security-test.com', org.id, memberRole, org.tenantId);
    const session = await insertSession(soleAdmin);
    await warmSession(session);
    const stream = await openStream(soleAdmin.id, session);

    const { error, response } = await call(deleteMe, { headers: session.headers });
    await expectRefusal({ response, error }, 409, 'last_admin');

    expectStillOpen(soleAdmin.id, stream);
    await warmSession(session);
  });

  it("must not keep a user a system admin deleted active via the user's open streams or the auth cache", async () => {
    const admin = await createSystemAdminUser('deleter@security-test.com');
    const adminSession = await insertSession(admin, { authMethod: 'passkey' });
    const user = await createTestUser('deleted@security-test.com');
    const bystander = await createTestUser('bystander@security-test.com');
    const [first, second] = [await insertSession(user), await insertSession(user)];
    const bystanderSession = await insertSession(bystander);
    for (const session of [first, second, bystanderSession]) await warmSession(session);
    const firstStream = await openStream(user.id, first);
    const secondStream = await openStream(user.id, second);
    const bystanderStream = await openStream(bystander.id, bystanderSession);

    const { response } = await call(batchDeleteUsers, { body: { ids: [user.id] }, headers: adminSession.headers });
    expect(response.status).toBe(200);

    await expectClosedWith(firstStream, 'unauthorized');
    await expectClosedWith(secondStream, 'unauthorized');
    await expectSignedOut(first.cookie, 'no_session');
    await expectSignedOut(second.cookie, 'no_session');

    expectStillOpen(bystander.id, bystanderStream);
    await warmSession(bystanderSession);
    await warmSession(adminSession);
  });
});
