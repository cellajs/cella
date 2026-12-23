// review:unreviewed

import { nanoid } from 'nanoid';
import { createTotp, generateTotpKey, signInWithTotp, stepUp } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultHeaders } from '../fixtures';
import {
  authCookie,
  cookieChange,
  createMfaToken,
  createTestSession,
  createTestUser,
  createTotpUser,
  expectRejection,
  sessionRow,
  sessionsOf,
  setCookiePair,
  testTotpSecret,
  tokenRowOf,
  totpCode,
} from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';
import { insertSession } from './session-helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp'] });

afterEach(async () => await clearSecurityTestData());

/** A TOTP code counts once on every route that checks codes, and verifies only within one step of now. */
describe('TOTP replay', async () => {
  const call = await createAppClient();

  /** Responds to a new second-factor challenge with `code`: each sign-in gets its own challenge. */
  const respondToChallenge = async (user: { id: string; email: string }, code: string) => {
    const mfaToken = await createMfaToken(user);
    const result = await call(signInWithTotp, { body: { code }, headers: { ...defaultHeaders, Cookie: authCookie('mfa-challenge', mfaToken) } });
    return { ...result, mfaToken };
  };

  it('must not complete a second-factor challenge via a replayed TOTP code', async () => {
    const user = await createTotpUser(`replay-${nanoid(8)}@security-test.com`);
    const code = totpCode();

    const first = await respondToChallenge(user, code);
    expect(first.response.status).toBe(204);

    const replay = await respondToChallenge(user, code);
    await expectRejection(replay, 401, 'totp_code_used');
    expect(cookieChange(replay.response, 'session')).toBeUndefined();
    expect(await tokenRowOf('mfa-challenge', replay.mfaToken)).toBeDefined();
    expect(await sessionsOf(user.id)).toHaveLength(1);

    // Positive control: the next code, a later step, completes the same challenge.
    const next = await call(signInWithTotp, {
      body: { code: totpCode(testTotpSecret, 1) },
      headers: { ...defaultHeaders, Cookie: authCookie('mfa-challenge', replay.mfaToken) },
    });
    expect(next.response.status).toBe(204);
    expect(await sessionsOf(user.id)).toHaveLength(2);
  });

  it('must not step up a session via a TOTP code already used to sign in', async () => {
    const user = await createTotpUser(`replay-step-up-${nanoid(8)}@security-test.com`);
    const code = totpCode();

    expect((await respondToChallenge(user, code)).response.status).toBe(204);

    const session = await insertSession(user);
    const { error, response } = await call(stepUp, { body: { totpCode: code }, headers: session.headers });
    await expectRejection({ response, error }, 401, 'totp_code_used');
    expect((await sessionRow(session.id)).steppedUpAt).toBeNull();
  });

  it('must not complete a second-factor challenge via the code that confirmed TOTP setup', async () => {
    const user = await createTestUser(`replay-setup-${nanoid(8)}@security-test.com`);
    const sessionCookie = await createTestSession(user);

    const generated = await call(generateTotpKey, { headers: { ...defaultHeaders, Cookie: sessionCookie } });
    expect(generated.response.status).toBe(200);
    const { manualKey } = dataOf(generated);
    const challengeCookie = setCookiePair(generated.response, 'totp-challenge');

    const code = totpCode(manualKey);
    const created = await call(createTotp, { body: { code }, headers: { ...defaultHeaders, Cookie: [sessionCookie, challengeCookie].join('; ') } });
    expect(created.response.status).toBe(201);

    const replay = await respondToChallenge(user, code);
    await expectRejection(replay, 401, 'totp_code_used');
    expect(cookieChange(replay.response, 'session')).toBeUndefined();

    // Positive control: the authenticator's next code signs in.
    expect((await respondToChallenge(user, totpCode(manualKey, 1))).response.status).toBe(204);
  });

  it('must not open two sessions via one TOTP code sent twice at once', async () => {
    const user = await createTotpUser(`replay-race-${nanoid(8)}@security-test.com`);
    const code = totpCode();

    const results = await Promise.all([respondToChallenge(user, code), respondToChallenge(user, code)]);
    const statuses = results.map(({ response }) => response.status).sort();
    expect(statuses).toEqual([204, 401]);
    expect(await sessionsOf(user.id)).toHaveLength(1);
  });

  it('must not verify a code two steps from now via the clock-drift window', async () => {
    const user = await createTotpUser(`window-${nanoid(8)}@security-test.com`);
    const stepMs = appConfig.totp.intervalInSeconds * 1000;

    // The clock stands mid-step, so each code is checked in the step it was computed in.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Math.floor(Date.now() / stepMs) * stepMs + stepMs / 2);
      for (const steps of [2, -2]) await expectRejection(await respondToChallenge(user, totpCode(testTotpSecret, steps)), 401, 'invalid_token');

      // Positive control: one step either side verifies, the earlier first because a code spends the steps before it.
      expect((await respondToChallenge(user, totpCode(testTotpSecret, -1))).response.status).toBe(204);
      expect((await respondToChallenge(user, totpCode(testTotpSecret, 1))).response.status).toBe(204);
    } finally {
      vi.useRealTimers();
    }
  });
});
