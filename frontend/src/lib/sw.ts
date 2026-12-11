// review status:unreviewed

/// <reference lib="webworker" />
import type { ListNotificationsResponse } from 'sdk';
import { ExpirationPlugin, type PrecacheEntry, Serwist, StaleWhileRevalidate } from 'serwist';
import type { ConfigMode } from 'shared';
import { servicePaths } from 'shared/config-builder/service-paths';
import type { NotificationPushPayload } from 'shared/push-payload';
import { shareLinkPath } from 'shared/share-link';
import { escapeRegExp } from 'shared/utils/escape-regexp';
import type { Releases } from '~/utils/app-update';
import { canonicalOriginUrl } from '~/utils/canonical-origin';

declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] };

declare const __BACKEND_URL__: string;
declare const __FRONTEND_URL__: string;
declare const __APP_MODE__: ConfigMode;
declare const __RELEASES__: Releases;

// A share link redirects on the server, and the cached shell's framing policy would block an embedded page.
const navigationDenylist = [
  /\.(?:txt|md|json)$/i,
  new RegExp(shareLinkPath),
  /^\/embed\//,
  /^\/\.well-known\//,
  ...Object.values(servicePaths).map((path) => new RegExp(`^${escapeRegExp(path)}/`)),
];

const docsFiles = new Set(['/static/openapi.json', '/static/types.gen.ts', '/static/zod.gen.ts']);

// A worker on a host other than `frontendUrl` answers from its precache, and a redirect of its script never evicts it.
// Such a host answers the script request with this file (cella-cli loadbalancer.ts), which takes over and leaves.
if (canonicalOriginUrl(self.location, __FRONTEND_URL__, __APP_MODE__)) {
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (event) => event.waitUntil(leaveHost()));
} else {
  // A new release waits until a tab posts `{type: 'SKIP_WAITING'}`: from the prompt, a reload or the idle takeover.
  const serwist = new Serwist({
    precacheEntries: self.__SW_MANIFEST,
    skipWaiting: false,
    clientsClaim: true,
    precacheOptions: { cleanupOutdatedCaches: true, concurrency: 10, navigateFallback: 'index.html', navigateFallbackDenylist: navigationDenylist },
    runtimeCaching: [
      {
        // Docs files keep stable names per release; the app appends ?v=<sha> so each release keys fresh cache entries.
        matcher: ({ url }) => url.origin === self.location.origin && (url.pathname.startsWith('/static/docs.gen/') || docsFiles.has(url.pathname)),
        handler: new StaleWhileRevalidate({ cacheName: 'docs-gen', plugins: [new ExpirationPlugin({ maxEntries: 40 })] }),
      },
    ],
  });
  serwist.addEventListeners();

  // While this worker waits, the reload prompt asks which releases it brings.
  self.addEventListener('message', (event) => {
    if (event.data?.type !== 'GET_RELEASES') return;
    const [port] = event.ports;
    if (!port) throw new Error('GET_RELEASES carries no reply port');
    port.postMessage(__RELEASES__);
  });
}

async function leaveHost(): Promise<void> {
  const names = await caches.keys();
  await Promise.all(names.map((name) => caches.delete(name)));
  await self.registration.unregister();
  // Claiming the replaced worker's pages lets this worker navigate them.
  await self.clients.claim();
  const clients = await self.clients.matchAll({ type: 'window' });
  await Promise.all(
    clients.map((client) => {
      const url = canonicalOriginUrl(new URL(client.url), __FRONTEND_URL__, __APP_MODE__);
      // `navigate` to another origin resolves null once it starts, and rejects on a page this worker does not control.
      return url ? client.navigate(url).catch(() => null) : null;
    }),
  );
}

// English only: the payload carries ids and a kind, never localized text.
const pushTitles: Record<string, string> = { mention: 'You were mentioned', reply: 'New reply', comment: 'New comment' };

self.addEventListener('push', (event) => {
  let data: NotificationPushPayload | null = null;
  try {
    data = event.data?.json() ?? null;
  } catch {
    // Not an app payload; showing nothing is safe since the server never sends opaque pushes.
  }
  if (data?.t !== 'notif') return;
  event.waitUntil(handleNotificationPush(data));
});

async function handleNotificationPush(data: NotificationPushPayload): Promise<void> {
  // Shown first for the `userVisibleOnly` contract; the tag collapses a burst per channel into one toast.
  await self.registration.showNotification(pushTitles[data.kind] ?? 'New notification', {
    tag: `notif-${data.channelId}`,
    data: { activityId: data.activityId, url: data.url },
  });
  await updateUnreadBadge();
}

/** The push carries no count; the API's recount is current and cheap. */
async function updateUnreadBadge(): Promise<void> {
  try {
    const response = await fetch(`${__BACKEND_URL__}/notifications?maxPageSize=1`, { credentials: 'include' });
    if (!response.ok) return;
    const { unreadCount }: Pick<ListNotificationsResponse, 'unreadCount'> = await response.json();
    await (unreadCount > 0 ? self.navigator.setAppBadge(unreadCount) : self.navigator.clearAppBadge());
  } catch {
    // Network error or expired auth: leave the badge unchanged.
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = typeof event.notification.data?.url === 'string' ? event.notification.data.url : '/';
  event.waitUntil(focusOrOpenApp(url));
});

/** A framed embedded page does not count as an open tab. */
async function focusOrOpenApp(url: string): Promise<void> {
  const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const existing = clientList.find((client) => client.frameType === 'top-level');
  if (!existing) {
    await self.clients.openWindow(url);
    return;
  }
  await existing.focus();
  if ('navigate' in existing) await existing.navigate(url);
}

// Re-subscribe after a rotation, or the device gets no pushes until the user toggles push off and on again.
self.addEventListener('pushsubscriptionchange', (event) => event.waitUntil(resubscribe(event.oldSubscription)));

async function resubscribe(oldSubscription: PushSubscription | null): Promise<void> {
  try {
    const applicationServerKey = oldSubscription?.options.applicationServerKey ?? undefined;
    const subscription = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    await fetch(`${__BACKEND_URL__}/push/subscriptions`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(subscription.toJSON()),
    });
  } catch {
    // Offline or permission revoked: the settings toggle recovers the subscription.
  }
}
