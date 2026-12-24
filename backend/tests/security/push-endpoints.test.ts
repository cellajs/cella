// review:unreviewed

import { createECDH, randomBytes } from 'node:crypto';
import { parse } from 'node:url';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { createPushSubscription, getPushVapid, removePushSubscription, revokeMySessions, revokeUserSessions, signOut, toggleMfa } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mockPastIsoDate } from '#/mocks';
import { devicesTable } from '#/modules/auth/core/devices/devices-db';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { isPushServiceEndpoint } from '#/modules/push/helpers/push-service-endpoint';
import { usersTable } from '#/modules/user/user-db';
import { defaultHeaders } from '../fixtures';
import {
  createSystemAdminUser,
  createTestUser,
  createTotpUser,
  expectRejection,
  insertPasskey,
  insertTestSession,
  type TestSessionOpts,
} from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { clearSecurityTestData } from './helpers';

// The registration limiter is under test: each test signs in its own user, whose budget starts empty.
vi.unmock('#/middlewares/rate-limiter/core');

const subscriptionKeys = () => ({ p256dh: createECDH('prime256v1').generateKeys('base64url'), auth: randomBytes(16).toString('base64url') });

const keys = subscriptionKeys();

/** One endpoint per push service, in the shape the service hands out. */
const realEndpoints = [
  'https://fcm.googleapis.com/fcm/send/test-fcm-token:APA91b-test_fcm_token',
  'https://updates.push.services.mozilla.com/wpush/v2/test-mozilla-token_0123',
  'https://web.push.apple.com/test-apple-token_0123',
  'https://wns2-par02p.notify.windows.com/w/?token=test%2bwns%2ftoken%3d%3d',
];

/** Where the server pushes to the user, one endpoint per browser. */
const endpointsOf = async (userId: string) =>
  (await db.select({ subscription: devicesTable.pushSubscription }).from(devicesTable).where(eq(devicesTable.userId, userId))).flatMap(
    ({ subscription }) => subscription?.endpoint ?? [],
  );

/** A browser the user signed in on: its session's headers. */
async function browserOf(user: { id: string }, opts: TestSessionOpts = {}) {
  const { id, cookie } = await insertTestSession(user, { deviceIdHash: nanoid(32), ...opts });
  return { id, headers: { ...defaultHeaders, Cookie: cookie } };
}

/**
 * The server POSTs each push to the registered endpoint: a user must not choose which host the server calls.
 * Registration takes only https at the default port of a `pushServiceHosts` host, read alike by `URL` and `url.parse`.
 */
describe('Push subscription endpoints', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  async function userWithSession() {
    const user = await createTestUser(`push-${nanoid(8)}@security-test.com`);
    return { user, headers: (await browserOf(user)).headers };
  }

  it.each([
    ['a cloud metadata address', 'https://169.254.169.254/latest/meta-data/'],
    ['an internal listener', 'https://localhost:4009/internal'],
    ['plain http to a push service', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['another port on a push service', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
    ['a host that starts with a push service name', 'https://fcm.googleapis.com.evil.example/fcm/send/abc'],
    ['a push service name as user info', 'https://web.push.apple.com@evil.example/abc'],
    ['the bare domain behind a wildcard', 'https://notify.windows.com/w/?token=abc'],
    ['a metadata address that url.parse ends at ;', 'https://169.254.169.254;.notify.windows.com/latest/meta-data/'],
    ['an internal listener that url.parse ends at ;', 'https://localhost;.notify.windows.com/internal'],
    ...['"', "'", '{', '}', '`'].map((char) => [`a host that url.parse ends at ${char}`, `https://evil.example${char}.notify.windows.com/x`]),
    ['a percent-encoded dot in a push service name', 'https://fcm%2Egoogleapis.com/fcm/send/abc'],
    ['a percent-encoded dot behind a wildcard', 'https://evil%2enotify.windows.com/w/?token=abc'],
  ])('must not register %s as a push endpoint', async (_, endpoint) => {
    const { user, headers } = await userWithSession();

    const { error, response } = await call(createPushSubscription, { body: { endpoint, keys }, headers });
    await expectRejection({ response, error }, 400, 'invalid_push_endpoint', endpoint);
    expect(await endpointsOf(user.id)).toEqual([]);
  });

  it('accepts no endpoint whose host under url.parse differs from the host that was checked', () => {
    const chars = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));
    const hex = (char: string) => char.charCodeAt(0).toString(16).padStart(2, '0');
    const probes = chars.flatMap((char) => [
      `https://evil.example${char}.notify.windows.com/x`,
      `https://fcm${char}googleapis.com/x`,
      `https://fcm.googleapis.com${char}/x`,
      `https://fcm%${hex(char)}googleapis.com/x`,
      `https://fcm%${hex(char).toUpperCase()}googleapis.com/x`,
    ]);

    for (const endpoint of [...realEndpoints, ...probes].filter(isPushServiceEndpoint)) {
      expect(parse(endpoint).hostname, endpoint).toBe(new URL(endpoint).hostname);
    }
  });

  it('must not register push subscriptions past 30 an hour for one user', async () => {
    const { headers } = await userWithSession();
    const register = (n: number) =>
      call(createPushSubscription, { body: { endpoint: `https://fcm.googleapis.com/fcm/send/paced-${n}`, keys }, headers });

    for (let n = 0; n < 30; n++) expect((await register(n)).response.status).toBe(204);
    await expectRejection(await register(30), 429, 'too_many_requests');

    // Another user's budget is their own (positive control).
    const other = await userWithSession();
    const { response } = await call(createPushSubscription, { body: { endpoint: realEndpoints[0], keys }, headers: other.headers });
    expect(response.status).toBe(204);
  });

  it("must not take over another user's push subscription via its endpoint", async () => {
    const owner = await userWithSession();
    const other = await userWithSession();
    const [endpoint] = realEndpoints;
    expect((await call(createPushSubscription, { body: { endpoint, keys }, headers: owner.headers })).response.status).toBe(204);

    // The other user stores it on their own browser and removes it again; the owner's stays through both.
    expect((await call(createPushSubscription, { body: { endpoint, keys: subscriptionKeys() }, headers: other.headers })).response.status).toBe(204);
    expect(await endpointsOf(owner.user.id)).toEqual([endpoint]);
    expect((await call(removePushSubscription, { headers: other.headers })).response.status).toBe(204);
    expect(await endpointsOf(other.user.id)).toEqual([]);
    expect(await endpointsOf(owner.user.id)).toEqual([endpoint]);
  });

  it('registers a subscription of each known push service, one per browser (positive control)', async () => {
    const { user, headers } = await userWithSession();

    for (const endpoint of realEndpoints) {
      expect((await call(createPushSubscription, { body: { endpoint, keys }, headers })).response.status, endpoint).toBe(204);
      expect(await endpointsOf(user.id)).toEqual([endpoint]);
    }
  });

  it('must not register pushes for an embedded session, which no sign-out from another browser identifies', async () => {
    const user = await createTestUser(`push-${nanoid(8)}@security-test.com`);
    const { headers } = await browserOf(user, { deviceIdHash: undefined });
    await expectRejection(await call(createPushSubscription, { body: { endpoint: realEndpoints[0], keys }, headers }), 403, 'forbidden');
  });
});

/** A lost or shared browser shows notification titles to whoever holds it: pushes end with the access they announce. */
describe('Pushes to a browser the user left', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  /** The user's current browser, another one signed in by a magic link and one whose session expired, each with push on; lists those still pushed to. */
  async function threeBrowsers(user: { id: string }, opts: TestSessionOpts = {}) {
    const current = await browserOf(user, opts);
    const other = await browserOf(user, { authMethod: 'magic' });
    const expired = await browserOf(user);
    const endpointOf = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
    for (const [name, { headers }] of Object.entries({ current, other, expired })) {
      const { response } = await call(createPushSubscription, { body: { endpoint: endpointOf(name), keys }, headers });
      expect(response.status).toBe(204);
    }
    await db.update(sessionsTable).set({ expiresAt: mockPastIsoDate() }).where(eq(sessionsTable.id, expired.id));
    const pushedTo = async () => (await endpointsOf(user.id)).map((endpoint) => endpoint.split('/').at(-1)).sort();
    return { current, other, pushedTo };
  }

  it('must not outlast a sign-out, and an expired session keeps its pushes', async () => {
    const { current, pushedTo } = await threeBrowsers(await createTestUser('push-sign-out@security-test.com'));
    expect((await call(signOut, { headers: current.headers })).response.status).toBe(204);
    expect(await pushedTo()).toEqual(['expired', 'other']);
  });

  it('must not outlast a session ended from another browser, nor reach a browser whose session had expired', async () => {
    const { current, other, pushedTo } = await threeBrowsers(await createTestUser('push-revoke@security-test.com'));
    expect((await call(revokeMySessions, { body: { ids: [other.id] }, headers: current.headers })).response.status).toBe(200);
    expect(await pushedTo()).toEqual(['current']);
    expect(dataOf(await call(getPushVapid, { headers: current.headers })).subscribed).toBe(true);
  });

  it('must not outlast the sessions MFA ends, and the browser that turned it on keeps its pushes', async () => {
    const user = await createTotpUser('push-mfa@security-test.com');
    await db.update(usersTable).set({ mfaRequired: false }).where(eq(usersTable.id, user.id));
    await insertPasskey(user);
    const { current, pushedTo } = await threeBrowsers(user, { steppedUpVia: 'totp' });
    expect((await call(toggleMfa, { body: { mfaRequired: true }, headers: current.headers })).response.status).toBe(200);
    expect(await pushedTo()).toEqual(['current']);
  });

  it('must not outlast the sessions a system admin ends', async () => {
    const user = await createTestUser('push-admin@security-test.com');
    const { pushedTo } = await threeBrowsers(user);
    const { headers } = await browserOf(await createSystemAdminUser('push-sysadmin@security-test.com'));
    expect((await call(revokeUserSessions, { path: { userId: user.id }, headers })).response.status).toBe(200);
    expect(await pushedTo()).toEqual([]);
  });
});
