// review:unreviewed

import { getMe, signInWithTotp, signOut } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultHeaders } from '../fixtures';
import { authCookie, createMfaToken, createTestSession, createTotpUser, expectRejection, sessionsOf, tokenRowOf, totpCode } from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp'] });

afterEach(async () => await clearSecurityTestData());

/** The browser is signed in and also holds the second-factor challenge of a sign-in it abandoned. */
describe('Sign-out with a pending MFA challenge', async () => {
  const call = await createAppClient();

  it('must not keep the session alive via a sign-out that carries an MFA challenge', async () => {
    const user = await createTotpUser('owner@security-test.com');
    const sessionCookie = await createTestSession(user);
    const otherSessionCookie = await createTestSession(user);
    const mfaToken = await createMfaToken(user);
    const mfaCookie = authCookie('mfa-challenge', mfaToken);
    const sessionHeaders = { ...defaultHeaders, Cookie: sessionCookie };

    // Cache the session first, so the rejection below also proves the cache entry was dropped.
    expect((await call(getMe, { headers: sessionHeaders })).response.status).toBe(200);

    const { response } = await call(signOut, { headers: { ...defaultHeaders, Cookie: `${sessionCookie}; ${mfaCookie}` } });
    expect(response.status).toBe(204);

    const afterwards = await call(getMe, { headers: sessionHeaders });
    await expectRejection(afterwards, 401, 'session_revoked');

    // Even the right code no longer completes the spent challenge.
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeUndefined();
    const completed = await call(signInWithTotp, { body: { code: totpCode() }, headers: { ...defaultHeaders, Cookie: mfaCookie } });
    await expectRejection(completed, 401, 'mfa-challenge_not_found');

    const sessions = await sessionsOf(user.id);
    expect(sessions.filter((session) => session.revokedAt)).toEqual([expect.objectContaining({ revokedBy: user.id, revocationReason: 'sign_out' })]);
    const other = await call(getMe, { headers: { ...defaultHeaders, Cookie: otherSessionCookie } });
    expect(other.response.status).toBe(200);
  });

  it('cancels a pending MFA challenge that has no session beside it', async () => {
    const user = await createTotpUser('owner@security-test.com');
    const mfaToken = await createMfaToken(user);

    const { response } = await call(signOut, { headers: { ...defaultHeaders, Cookie: authCookie('mfa-challenge', mfaToken) } });

    expect(response.status).toBe(204);
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeUndefined();
  });
});
