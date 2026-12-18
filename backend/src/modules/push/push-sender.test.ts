// review:unreviewed

import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebPushError } from 'web-push';
import { type NotificationPushPayload, type PushSendDeps, sendNotificationPush } from './push-sender';

const payload: NotificationPushPayload = { t: 'notif', activityId: 'act-1', channelId: 'chan-1', kind: 'mention' };

/** An endpoint on a host in `appConfig.pushServiceHosts`: the send-time host check lets it through. */
const endpointOf = (userId: string) => `https://fcm.googleapis.com/fcm/send/${userId}`;
const mozillaEndpointOf = (userId: string) => `https://updates.push.services.mozilla.com/wpush/v2/${userId}`;

const subscription = (endpoint: string) => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } });

function makeDeps(overrides: Partial<PushSendDeps> = {}) {
  const sent: string[] = [];
  const cleared: { userIds: string[]; endpoints: string[] }[] = [];
  const deps: PushSendDeps = {
    send: async (sub) => {
      sent.push(sub.endpoint);
    },
    findSubscriptions: async (userIds) => userIds.map((id) => subscription(endpointOf(id))),
    clearGone: async (userIds, endpoints) => {
      cleared.push({ userIds, endpoints });
    },
    hasOpenStream: () => false,
    throttledServices: new Map(),
    ...overrides,
  };
  return { deps, sent, cleared };
}

const statusError = (statusCode: number, headers = {}) =>
  new WebPushError('Received unexpected response code', statusCode, headers, '', 'https://push.test');

afterEach(() => vi.useRealTimers());

describe('sendNotificationPush', () => {
  it('sends to every subscriber without an open stream', async () => {
    const { deps, sent } = makeDeps();
    await sendNotificationPush(['u1', 'u2'], payload, deps);
    expect(sent).toEqual([endpointOf('u1'), endpointOf('u2')]);
  });

  it('skips users with an active SSE connection: their inbox refreshes off onChangeEvent', async () => {
    const { deps, sent } = makeDeps({ hasOpenStream: (userId) => userId === 'u1' });
    await sendNotificationPush(['u1', 'u2'], payload, deps);
    expect(sent).toEqual([endpointOf('u2')]);
  });

  it('clears subscriptions the push service reports gone (404/410) and keeps sending the rest', async () => {
    const { deps, sent, cleared } = makeDeps({
      send: async (sub) => {
        if (sub.endpoint.endsWith('u1')) throw statusError(410);
        sent.push(sub.endpoint);
      },
    });
    await sendNotificationPush(['u1', 'u2'], payload, deps);
    expect(cleared).toEqual([{ userIds: ['u1', 'u2'], endpoints: [endpointOf('u1')] }]);
    expect(sent).toEqual([endpointOf('u2')]);
  });

  it("drops only a rate-limited push service's pushes, and sends it none until its Retry-After ends", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const users = Array.from({ length: 20 }, (_, i) => `u${i}`);
    const fcm = (endpoints: string[]) => endpoints.filter((endpoint) => endpoint.startsWith('https://fcm.'));
    let limited = true;
    const { deps, sent } = makeDeps({
      findSubscriptions: async (userIds) => userIds.map((id, i) => subscription(i % 2 ? mozillaEndpointOf(id) : endpointOf(id))),
      send: async (sub) => {
        if (limited && sub.endpoint === endpointOf('u0')) throw statusError(429, { 'retry-after': '120' });
        sent.push(sub.endpoint);
      },
    });

    // After u0's 429, fewer than FCM's other nine users get a push; all ten Mozilla users get one.
    await sendNotificationPush(users, payload, deps);
    expect(fcm(sent).length).toBeLessThan(9);
    expect(sent.length - fcm(sent).length).toBe(10);

    sent.length = 0;
    limited = false;
    await sendNotificationPush(users, payload, deps);
    expect(fcm(sent)).toEqual([]);
    expect(sent).toHaveLength(10);

    sent.length = 0;
    vi.setSystemTime(Date.now() + 121_000);
    await sendNotificationPush(users, payload, deps);
    expect(sent).toHaveLength(20);
  });

  it('never throws: a failing dependency is contained', async () => {
    const { deps } = makeDeps({
      findSubscriptions: async () => {
        throw new Error('db down');
      },
    });
    await expect(sendNotificationPush(['u1'], payload, deps)).resolves.toBeUndefined();
  });

  it('never sends to a stored subscription whose host is not a known push service', async () => {
    const { deps, sent } = makeDeps({
      findSubscriptions: async () => [
        subscription('https://169.254.169.254/latest/meta-data/'),
        subscription('https://169.254.169.254;.notify.windows.com/latest/meta-data/'),
        subscription(endpointOf('u1')),
      ],
    });
    await sendNotificationPush(['u1'], payload, deps);
    expect(sent).toEqual([endpointOf('u1')]);
  });

  it('sends nothing when everyone has an open stream', async () => {
    const { deps, sent } = makeDeps({ hasOpenStream: () => true });
    await sendNotificationPush(['u1', 'u2'], payload, deps);
    expect(sent).toEqual([]);
  });
});
