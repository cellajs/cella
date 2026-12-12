// review status:unreviewed

import { Hono } from 'hono';
import { signInWithTotp } from 'sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { Env } from '#/core/context';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import { defaultHeaders } from '../fixtures';
import {
  authCookie,
  cookieChange,
  createMfaToken,
  createTotpUser,
  expectRefusal,
  getUserByEmail,
  insertPasskey,
  sessionsOf,
  tokenRowOf,
  totpCode,
  wrongTotpCode,
} from '../helpers';
import { type PasskeyAssertion, softwarePasskey } from '../software-passkey';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, passkeyChallenge, passkeySignIn } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp'] });

afterEach(async () => await clearSecurityTestData());

/** A second-factor challenge ends when its factor verifies, and only then: a copied cookie opens no second session. */
describe('Second-factor challenge', async () => {
  const call = await createAppClient();

  const totpSignIn = (code: string, cookie: string) => call(signInWithTotp, { body: { code }, headers: { ...defaultHeaders, Cookie: cookie } });

  it("must not open a second session via a completed challenge's mfa-challenge cookie", async () => {
    const user = await createTotpUser('owner@security-test.com');
    const mfaToken = await createMfaToken(user);
    const mfaCookie = authCookie('mfa-challenge', mfaToken);

    const first = await totpSignIn(totpCode(), mfaCookie);
    expect(first.response.status).toBe(204);
    expect(cookieChange(first.response, 'session')).toBe('set');

    // The browser's cookie, sent again with a right code, finds the challenge spent.
    const replay = await totpSignIn(totpCode(), mfaCookie);
    await expectRefusal(replay, 401, 'mfa-challenge_not_found');
    expect(cookieChange(replay.response, 'session')).toBeUndefined();
    expect(await sessionsOf(user.id)).toHaveLength(1);
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeUndefined();
  });

  // A sign-in method added later that goes straight to the session, past the challenge, gets none.
  it('must not start a session for an account with MFA on from a first factor alone', async () => {
    await createTotpUser('owner@security-test.com');
    const [user] = await getUserByEmail('owner@security-test.com');
    const signIn = (start: (ctx: Parameters<typeof setUserSession>[0]) => Promise<void>) =>
      new Hono<Env>()
        .onError((err, ctx) => ctx.text(err.message, 500))
        .get('/', async (ctx) => {
          await start(ctx);
          return ctx.body(null, 204);
        })
        .request('/', { headers: defaultHeaders });

    const firstFactor = await signIn((ctx) => setUserSession(ctx, user, 'magic', 'regular'));
    expect([firstFactor.status, await firstFactor.text()]).toEqual([500, 'A magic sign-in alone starts no session for an account with MFA on']);
    expect(await sessionsOf(user.id)).toHaveLength(0);

    const secondFactor = await signIn((ctx) => setUserSession(ctx, user, 'magic', 'mfa', { steppedUpVia: 'totp' }));
    expect(secondFactor.status).toBe(204);
    expect(await sessionsOf(user.id)).toHaveLength(1);
  });

  it('keeps the challenge open after a wrong code, and completes it with the right one (positive control)', async () => {
    const user = await createTotpUser('owner@security-test.com');
    const mfaToken = await createMfaToken(user);
    const mfaCookie = authCookie('mfa-challenge', mfaToken);

    const failed = await totpSignIn(wrongTotpCode(), mfaCookie);
    await expectRefusal(failed, 401, 'invalid_token');
    expect(cookieChange(failed.response, 'session')).toBeUndefined();
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeDefined();

    const completed = await totpSignIn(totpCode(), mfaCookie);
    expect(completed.response.status).toBe(204);
    expect(cookieChange(completed.response, 'session')).toBe('set');
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeUndefined();
  });

  it("must not open a second session via a completed challenge's cookie and a passkey", async () => {
    const user = await createTotpUser('owner@security-test.com');
    const passkey = await insertPasskey(user);
    const mfaCookie = authCookie('mfa-challenge', await createMfaToken(user));

    const issued = await passkeyChallenge('mfa', mfaCookie);
    const first = await passkeySignIn(passkey.assert(issued.challenge, { counter: 1 }), `${mfaCookie}; ${issued.cookie}`, 'mfa');
    expect(first.response.status).toBe(204);
    expect(cookieChange(first.response, 'session')).toBe('set');

    // The spent cookie gets no new passkey challenge: the replay has no challenge to sign.
    const replay = await passkeySignIn(passkey.assert('no-challenge', { counter: 2 }), mfaCookie, 'mfa');
    await expectRefusal(replay, 401, 'mfa-challenge_not_found');
    expect(cookieChange(replay.response, 'session')).toBeUndefined();
    expect(await sessionsOf(user.id)).toHaveLength(1);
  });

  it('keeps the challenge open after a failed passkey response, and completes it with a valid one (positive control)', async () => {
    const user = await createTotpUser('owner@security-test.com');
    const passkey = await insertPasskey(user);
    const mfaToken = await createMfaToken(user);
    const mfaCookie = authCookie('mfa-challenge', mfaToken);

    const answer = async (sign: (challenge: string) => PasskeyAssertion) => {
      const issued = await passkeyChallenge('mfa', mfaCookie);
      return passkeySignIn(sign(issued.challenge), `${mfaCookie}; ${issued.cookie}`, 'mfa');
    };

    // Signed by another key under this passkey's id.
    const failed = await answer((challenge) => ({ ...softwarePasskey().assert(challenge), id: passkey.credentialId, rawId: passkey.credentialId }));
    await expectRefusal(failed, 401, 'passkey_verification_failed');
    expect(cookieChange(failed.response, 'session')).toBeUndefined();
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeDefined();

    const completed = await answer((challenge) => passkey.assert(challenge));
    expect(completed.response.status).toBe(204);
    expect(cookieChange(completed.response, 'session')).toBe('set');
    expect(await tokenRowOf('mfa-challenge', mfaToken)).toBeUndefined();
  });
});
