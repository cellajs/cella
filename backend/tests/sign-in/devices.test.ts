// review status:unreviewed

import { eq } from 'drizzle-orm';
import { getMyAuth, type MeAuth, signInWithTotp } from 'sdk';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { actorsTable } from '#/modules/actors/actors-db';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { devicesTable } from '#/modules/auth/core/devices/devices-db';
import { recordDevice } from '#/modules/auth/core/devices/operations/record-device';
import { sendNewSignInEmail } from '#/modules/auth/core/devices/operations/send-sign-in-emails';
import type { SignInContext } from '#/modules/auth/core/sessions/helpers/sign-in-context';
import { createSession } from '#/modules/auth/core/sessions/operations/create-session';
import { hashDeviceIdForUser } from '#/utils/hash-pii';
import { defaultHeaders, signUpUser } from '../fixtures';
import { authCookie, createMfaToken, createTestSession, createTestUser, createTotpUser, sentEmails, setCookiePair } from '../helpers';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

// New-device emails are under test, not authenticator codes: every TOTP check passes.
vi.mock('#/modules/auth/flows/totps/operations/verify-totp', () => ({ verifyTotp: vi.fn().mockResolvedValue(0) }));

setTestConfig({ enabledAuthMethods: ['passkey', 'totp'] });

afterEach(async () => await clearDatabase());

const browser = (deviceId = nanoid(24)): SignInContext => ({
  rawIp: null,
  regionCode: 'NL',
  asn: null,
  device: { name: null, type: 'desktop', os: 'macOS', browser: 'Firefox' },
  deviceId,
});

/** `createTestUser` leaves `lastSignInAt` empty. */
const seedEarlierSignIn = (userId: string) =>
  db
    .update(actorsTable)
    .set({ lastSignInAt: new Date(Date.now() - 86_400_000).toISOString() })
    .where(eq(actorsTable.id, userId));

const devicesOf = (userId: string) => db.select().from(devicesTable).where(eq(devicesTable.userId, userId));

const newSignInEmails = () =>
  sentEmails()
    .map(({ statics }) => statics as { type: string; details: Record<string, string> })
    .filter((statics) => statics.type === 'new-sign-in');

const signIn = async (user: Awaited<ReturnType<typeof createTestUser>>, context: SignInContext, authMethod: AuthMethod = 'passkey') => {
  const { newDevice } = await createSession(user, context, authMethod);
  if (newDevice) await sendNewSignInEmail({ user, authMethod, newDevice });
  return newDevice;
};

describe('recordDevice', () => {
  it('reports a browser as new once, then only moves when it was last seen', async () => {
    const user = await createTestUser(signUpUser.email);
    const deviceId = nanoid(24);

    const first = await recordDevice(user.id, deviceId);
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString();
    await db.update(devicesTable).set({ createdAt: lastWeek, lastSignInAt: lastWeek });
    const again = await recordDevice(user.id, deviceId);

    expect(first.isNew).toBe(true);
    expect(again.isNew).toBe(false);
    expect(first.deviceIdHash).toBe(hashDeviceIdForUser(deviceId, user.id));

    const [row] = await devicesOf(user.id);
    expect(new Date(row.lastSignInAt).getTime()).toBeGreaterThan(new Date(row.createdAt).getTime());
  });

  it('treats one shared browser as new for each user', async () => {
    const alice = await createTestUser('alice@example.com');
    const bob = await createTestUser('bob@example.com');
    const deviceId = nanoid(24);

    const forAlice = await recordDevice(alice.id, deviceId);
    const forBob = await recordDevice(bob.id, deviceId);

    expect(forAlice.isNew).toBe(true);
    expect(forBob.isNew).toBe(true);
    expect(forAlice.deviceIdHash).not.toBe(forBob.deviceIdHash);
  });

  it('lets exactly one of several parallel sign-ins see the browser as new', async () => {
    const user = await createTestUser(signUpUser.email);
    const deviceId = nanoid(24);

    const results = await Promise.all(Array.from({ length: 5 }, () => recordDevice(user.id, deviceId)));

    expect(results.filter((result) => result.isNew)).toHaveLength(1);
  });
});

describe('new sign-in email', () => {
  it('goes out for an unseen browser on an account that signed in before', async () => {
    const user = await createTestUser(signUpUser.email);
    await seedEarlierSignIn(user.id);

    await signIn(user, browser());

    expect(newSignInEmails()).toHaveLength(1);
    expect(newSignInEmails()[0].details).toEqual({ authMethod: 'Passkey' });

    const [row] = await devicesOf(user.id);
    expect(row.emailedAt).toBeTruthy();
  });

  it('stays silent for the first sign-in of a new account, and for the same browser afterwards', async () => {
    const user = await createTestUser(signUpUser.email);
    const context = browser();

    const first = await signIn(user, context);
    const second = await signIn(user, context);

    expect(first).toMatchObject({ previousSignInAt: null });
    expect(second).toBeNull();
    expect(newSignInEmails()).toHaveLength(0);
    expect(await devicesOf(user.id)).toHaveLength(1);
  });

  it.each(['magic', 'email'] as const)('records but does not email a %s sign-in, which went through the inbox', async (authMethod) => {
    const user = await createTestUser(signUpUser.email);
    await seedEarlierSignIn(user.id);
    const context = browser();

    await signIn(user, context, authMethod);
    // The inbox sign-in records the browser: a later passkey sign-in from the same browser is not new.
    const later = await signIn(user, context, 'passkey');

    expect(later).toBeNull();
    expect(newSignInEmails()).toHaveLength(0);
    expect(await devicesOf(user.id)).toHaveLength(1);
  });

  it('stops after three emails in a day while still recording the browser', async () => {
    const user = await createTestUser(signUpUser.email);
    await seedEarlierSignIn(user.id);

    for (let i = 0; i < 4; i++) await signIn(user, browser());

    expect(newSignInEmails()).toHaveLength(3);
    const rows = await devicesOf(user.id);
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.emailedAt)).toHaveLength(3);
  });

  it('does not let a mailer failure surface', async () => {
    const user = await createTestUser(signUpUser.email);
    await seedEarlierSignIn(user.id);
    vi.mocked(mailer.sendEmails).mockRejectedValueOnce(new Error('email provider down'));

    await expect(signIn(user, browser())).resolves.toBeTruthy();
  });
});

describe('new sign-in email through the sign-in endpoint', async () => {
  const call = await createAppClient();

  // An institution sign-in through its MFA challenge: a sign-in through the inbox would send no email.
  const signInWithMfa = async (user: { id: string; email: string }, deviceCookie?: string) => {
    const mfaToken = await createMfaToken(user, 'surfconext');
    const cookies = [authCookie('mfa-challenge', mfaToken), deviceCookie].filter(Boolean).join('; ');
    const { response } = await call(signInWithTotp, { body: { code: '123456' }, headers: { ...defaultHeaders, Cookie: cookies } });
    expect(response.status).toBe(204);
    return setCookiePair(response, 'device-id');
  };

  it('emails an mfa sign-in from an unseen browser, and not the next one carrying its device id', async () => {
    const user = await createTotpUser(signUpUser.email);
    await seedEarlierSignIn(user.id);

    const deviceCookie = await signInWithMfa(user);
    await vi.waitFor(() => expect(newSignInEmails()).toHaveLength(1));
    expect(newSignInEmails()[0].details.authMethod).toBe('SURFconext');

    await signInWithMfa(user, deviceCookie);
    // Wait for a wrongly sent second email to arrive before asserting there is none.
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(newSignInEmails()).toHaveLength(1);
    expect(await devicesOf(user.id)).toHaveLength(1);
  });
});

describe('sessions list flags sessions from a new browser', async () => {
  const call = await createAppClient();

  const sessionsOf = async (user: { id: string }) => {
    const { data, response } = await call(getMyAuth, { headers: { ...defaultHeaders, Cookie: await createTestSession(user) } });
    expect(response.status).toBe(200);
    // The test client types data as unknown; the SDK already consumed the body.
    return (data as MeAuth).sessions;
  };

  it('flags a browser first seen this week, never the first one known', async () => {
    const user = await createTestUser(signUpUser.email);
    const known = await createSession(user, browser(), 'passkey');
    const recent = await createSession(user, browser(), 'passkey');

    const sessions = await sessionsOf(user);

    expect(sessions.find(({ id }) => id === known.sessionId)?.newDevice).toBe(false);
    expect(sessions.find(({ id }) => id === recent.sessionId)?.newDevice).toBe(true);
    // The requesting session carries no device id at all.
    expect(sessions.find(({ current }) => current)?.newDevice).toBe(false);
  });

  it('stops flagging a browser once it has been known for longer than a session lives', async () => {
    const user = await createTestUser(signUpUser.email);
    await createSession(user, browser(), 'passkey');
    const aged = await createSession(user, browser(), 'passkey');

    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const nineDaysAgo = new Date(Date.now() - 9 * 86_400_000).toISOString();
    await db.update(devicesTable).set({ createdAt: nineDaysAgo }).where(eq(devicesTable.userId, user.id));
    await db
      .update(devicesTable)
      .set({ createdAt: eightDaysAgo })
      .where(eq(devicesTable.deviceIdHash, aged.newDevice?.deviceIdHash ?? ''));

    const sessions = await sessionsOf(user);
    expect(sessions.every(({ newDevice }) => !newDevice)).toBe(true);
  });
});
