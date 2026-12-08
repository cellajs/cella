import {
  type Breadcrumb,
  browserSessionIntegration,
  browserTracingCoreIntegration,
  captureException,
  captureSession,
  fetchTracingIntegration,
  getIsolationScope,
  init,
  logger,
  setAttribute,
  setUser,
} from '@sentry/browser';
import { type AnyRouter, isNotFound, isRedirect } from '@tanstack/react-router';
import { client } from 'sdk/client.gen';
import { appConfig } from 'shared';
import { monitoringDsn } from 'shared/monitoring-dsn';
import { scrubUrl } from 'shared/telemetry/scrub-url';
import type { CleanSpanAttributes } from 'shared/telemetry/tracing';
import { escapeRegExp } from 'shared/utils/escape-regexp';
import { env } from '~/env';
import { ApiError } from '~/lib/api';
import { boundaryOf } from '~/lib/boundary';
import { memoryBoot } from '~/lib/memory-boot';
import { useUserStore } from '~/modules/user/user-store';

/** A build machine's `VITE_MONITORING_DSN` never redirects a deployed page. */
const dsn = (appConfig.mode === 'development' || appConfig.mode === 'tunnel' ? env.VITE_MONITORING_DSN : undefined) ?? monitoringDsn;

export const monitoringEnabled = !!dsn && !memoryBoot;

/** A session keeps the user it started with. */
const identify = (userId: string | null) => setUser(userId ? { id: userId } : null);

const pageSessionId = (): string | undefined => getIsolationScope().getSession()?.sid;

/** The server records this `baggage` entry on the request's spans. */
export const setSessionBaggage = (headers: Headers) => {
  const sessionId = pageSessionId();
  if (sessionId) headers.set('baggage', `session.id=${sessionId}`);
};

/** A plain object or an array, as the SDK builds an event and a breadcrumb. */
const isPlainContainer = (value: unknown): value is object =>
  Array.isArray(value) || (typeof value === 'object' && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value)));

/**
 * Puts every string `target` holds, at any depth, through the redaction the backend's logs and spans use, in place. An
 * address can sit in any field: the SDK names the page, fragment and all, as the file of an uncaught error without a
 * stack. A fragment carries a launch's handoff code and a share code, and the SDK's own filter covers a few query keys.
 */
const scrubStrings = <T extends object>(target: T, seen = new WeakSet<object>()): T => {
  if (seen.has(target)) return target;
  seen.add(target);
  for (const [key, value] of Object.entries(target)) {
    if (typeof value === 'string') Reflect.set(target, key, scrubUrl(value));
    else if (isPlainContainer(value)) scrubStrings(value, seen);
  }
  return target;
};

/** Attributes the SDK quotes for a clicked or typed-in element; a label can show a member's name or an address. */
const labelAttributes = /\[(?:aria-label|title|alt)="[\s\S]*?"\](?=\[| > |$)/g;

const scrubBreadcrumb = (breadcrumb: Breadcrumb): Breadcrumb => {
  scrubStrings(breadcrumb);
  if (breadcrumb.category?.startsWith('ui.') && breadcrumb.message) breadcrumb.message = breadcrumb.message.replace(labelAttributes, '');
  return breadcrumb;
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

const plainHost = /^[A-Za-z0-9.-]{1,253}$/;

/** Short and plain only, so an address or free text stays in the browser. */
const plainCampaign = /^[A-Za-z0-9._~+-]{1,100}$/;

/** Referring host and campaign of a page load. A referrer on the page's own host is a reload or an in-app link. */
export const arrivalOf = (referrer: string, page: Pick<Location, 'hostname' | 'search'>): Record<string, string> => {
  const arrival: Record<string, string> = {};
  const referrerHost = hostOf(referrer);
  if (plainHost.test(referrerHost) && referrerHost !== page.hostname) arrival['page.referrer_host'] = referrerHost;
  const search = new URLSearchParams(page.search);
  for (const key of ['source', 'medium', 'campaign']) {
    const value = search.get(`utm_${key}`);
    if (value && plainCampaign.test(value)) arrival[`utm.${key}`] = value;
  }
  return arrival;
};

/** Sends the visible seconds as the session's duration on each hide: the SDK's session updates carry none. */
const trackVisibleTime = () => {
  let visibleMs = 0;
  let shownAt = document.visibilityState === 'visible' ? performance.now() : undefined;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      shownAt ??= performance.now();
      return;
    }
    if (shownAt === undefined) return;
    visibleMs += performance.now() - shownAt;
    shownAt = undefined;
    const session = getIsolationScope().getSession();
    if (!session) return;
    session.duration = visibleMs / 1000;
    // Stamps the send time, like the SDK's own updates.
    session.timestamp = Date.now() / 1000;
    captureSession();
  });
};

/** Read before the router rewrites the address; undefined once the first page view is sent. */
let arrival: Record<string, string> | undefined;

if (monitoringEnabled) {
  // Set before the session starts: a page loaded signed in names its user in the session's first update.
  let userId = useUserStore.getState().user?.id ?? null;
  identify(userId);
  useUserStore.subscribe(({ user }) => {
    if ((user?.id ?? null) === userId) return;
    userId = user?.id ?? null;
    identify(userId);
  });

  init({
    dsn,
    release: __APP_VERSION__,
    environment: appConfig.mode,
    integrations: [
      // The default since SDK version 11; named here so a later default cannot change the lifecycle.
      browserSessionIntegration({ lifecycle: 'page' }),
      // A trace per page load and navigation, with its headers on API requests. No span is sent: no sample rate.
      browserTracingCoreIntegration(),
      fetchTracingIntegration(),
    ],
    // The authorization server too: the consent page's requests go there.
    tracePropagationTargets: [appConfig.backendUrl, appConfig.oauthUrl].map((url) => new RegExp(`^${escapeRegExp(url)}(/|$)`)),
    propagateTraceparent: true,
    // No address is inferred and no cookie read; the user is the id `identify` sets.
    dataCollection: { userInfo: false, cookies: false },
    // The server reports its own failed responses; the trace ties this page to the server's report.
    beforeSend: (event, hint) => (hint.originalException instanceof ApiError ? null : scrubStrings(event)),
    // Of the app's console output, only warnings and errors leave the page: they precede a failure.
    beforeBreadcrumb: (breadcrumb) =>
      breadcrumb.category === 'console' && breadcrumb.level !== 'warning' && breadcrumb.level !== 'error' ? null : scrubBreadcrumb(breadcrumb),
  });

  // The backend's request span records the page's session; the SDK's `baggage` entries follow the session entry.
  client.interceptors.request.use((request) => {
    setSessionBaggage(request.headers);
    return request;
  });

  // Names the page load's session on every log record.
  const sessionId = pageSessionId();
  if (sessionId) setAttribute('session.id', sessionId);
  arrival = arrivalOf(document.referrer, window.location);
  trackVisibleTime();
}

/** The record's body and its `event.name`; a monitor finds page views by the attribute. */
const pageViewEvent = 'page.viewed';

/** Sends a `page.viewed` record per new path with the route pattern, never the address; a not-found page sends none. */
export const trackPageViews = (router: AnyRouter) => {
  if (!monitoringEnabled) return;
  router.subscribe('onResolved', ({ pathChanged }) => {
    if (!pathChanged) return;
    const { matches } = router.state;
    const route = matches.at(-1);
    if (!route || matches.some((match) => match.status === 'notFound' || match._notFound)) return;
    const boundary = boundaryOf(matches.map((match) => match.staticData));
    logger.info(pageViewEvent, {
      'event.name': pageViewEvent,
      'url.template': route.fullPath,
      ...(boundary && { 'page.boundary': boundary }),
      ...arrival,
    });
    arrival = undefined;
  });
};

/** Reports an ok response that fails the spec check, which the global query error handler never shows. */
export const reportRejectedResponse = (error: unknown, path: string, status: number) => {
  console.error('[api] response does not match the spec', { path, status }, error);
  if (monitoringEnabled) captureException(error, { contexts: { api: { path, status } } });
};

/** The `main.tsx` root hook behind each scope. */
const reactHooks = { boundary: 'onCaughtError', uncaught: 'onUncaughtError' } as const;

/** The only report of an unhandled error; both scopes count as unhandled, which ends the page's session unstable. */
export const reportReactError = (scope: keyof typeof reactHooks, error: unknown, componentStack?: string | null) => {
  if (isNotFound(error) || isRedirect(error)) return;
  const hook = reactHooks[scope];
  console.error(`[react:${hook}]`, error, componentStack ? `\n${componentStack}` : '');
  if (!monitoringEnabled) return;
  captureException(error, {
    mechanism: { type: 'auto.function.react.error_handler', handled: false, data: { hook } },
    captureContext: { contexts: { react: { componentStack } } },
  });
};

/** For a failure the app caught and continued from; it counts as handled and the page's session stays stable. */
export const reportHandledError = (name: string, error: unknown, attributes: CleanSpanAttributes) => {
  if (monitoringEnabled) captureException(error, { tags: { failure: name }, contexts: { failure: attributes } });
};
