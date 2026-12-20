// review:reviewed by:flipvanhaaren (2026-12-16, 51d724e4)

/// <reference lib="webworker" />
import { ExpirationPlugin, type PrecacheEntry, Serwist, StaleWhileRevalidate } from 'serwist';
import type { NotificationPushPayload } from 'shared/push-payload';
import { linkCodePathname, linkPagePath, shortLinkPath } from 'shared/short-link';
import { isRecord } from 'shared/utils/as-record';
import { escapeRegExp } from 'shared/utils/escape-regexp';
import { parseJson } from 'shared/utils/parse-json';
import type { Releases } from '~/service-worker/app-update';
import { swMessage } from '~/service-worker/sw-messages';

declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] };

declare const __BACKEND_URL__: string;
declare const __RELEASES__: Releases;
declare const __SERVICE_PATHS__: readonly string[];

// A short link redirects on the server, and the cached shell's framing policy would block an embedded page.
const navigationDenylist = [
  /\.(?:txt|md|json)$/i,
  new RegExp(shortLinkPath),
  /^\/embed\//,
  /^\/\.well-known\//,
  ...__SERVICE_PATHS__.map((path) => new RegExp(`^${escapeRegExp(path)}/`)),
];

const docsFiles = new Set(['/static/openapi.json', '/static/types.gen.ts', '/static/zod.gen.ts']);

const linkCodePath = new RegExp(linkCodePathname);

/** How long a short link waits for the server before its app page opens from the cached shell. */
const shortLinkServerMs = 3000;

// Ahead of Serwist's listener: the server knows whether a short link's row is shared, which opens it to a visitor.
// Without an answer the app page opens from the cached shell, for a signed-in reader whose device holds the row.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  const url = new URL(event.request.url);
  const code = url.origin === self.location.origin ? linkCodePath.exec(url.pathname)?.[1] : undefined;
  if (!code) return;

  const appPage = () => Response.redirect(new URL(linkPagePath(code), self.location.origin));
  const unanswered = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The server did not answer in time')), shortLinkServerMs));
  event.respondWith(Promise.race([fetch(event.request), unanswered]).then((response) => (response.status >= 500 ? appPage() : response), appPage));
});

// A new release waits until a browser tab posts `swMessage.skipWaiting`: from the prompt, a reload or the idle takeover.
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
  if (event.data?.type !== swMessage.getReleases) return;
  const [port] = event.ports;
  if (!port) throw new Error(`${swMessage.getReleases} carries no reply port`);
  port.postMessage(__RELEASES__);
});

// English only: the payload carries ids and a kind, never localized text.
const pushTitles: Record<string, string> = { mention: 'You were mentioned', reply: 'New reply', comment: 'New comment' };

/** Checked by hand: the worker bundle carries no Zod. */
const isNotificationPush = (value: unknown): value is NotificationPushPayload =>
  isRecord(value) &&
  value.t === 'notif' &&
  typeof value.activityId === 'string' &&
  typeof value.channelId === 'string' &&
  typeof value.kind === 'string' &&
  (value.url === undefined || typeof value.url === 'string');

self.addEventListener('push', (event) => {
  const data = event.data ? parseJson(event.data.text()) : undefined;
  // Not an app payload; showing nothing is safe since the server never sends opaque pushes.
  if (!isNotificationPush(data)) return;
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
    const body = await response.json();
    const unreadCount = isRecord(body) ? body.unreadCount : undefined;
    if (typeof unreadCount !== 'number') return;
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

/** A framed embedded page does not count as an open browser tab. */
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
