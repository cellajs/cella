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

/**
 * The DSN this page reports its errors, sessions and page views to, in the Sentry envelope protocol. In development and
 * tunnel `VITE_MONITORING_DSN` wins when this machine sets it; without it, and in every other mode, the mode's config
 * names the DSN (`monitoringDsn`). A build machine's variable never redirects a deployed page. Empty, nothing is sent.
 */
const dsn = (appConfig.mode === 'development' || appConfig.mode === 'tunnel' ? env.VITE_MONITORING_DSN : undefined) ?? monitoringDsn;

/** Whether the browser reports its errors, sessions and page views. */
export const monitoringEnabled = !!dsn && !memoryBoot;

/** Names the signed-in user by their opaque id and nothing else, or nobody; a session keeps the user it started with. */
const identify = (userId: string | null) => setUser(userId ? { id: userId } : null);

/** The id of this page load's session, which every API request names in its `baggage`. */
const pageSessionId = (): string | undefined => getIsolationScope().getSession()?.sid;

/** Names this page load's session in a request's `baggage`, which the server records on the request's spans; nothing without one. */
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

/**
 * The attributes the SDK quotes when it names a clicked or typed-in element. A page labels an element with what it
 * shows, such as a member's name on an avatar or an address in an invite list.
 */
const labelAttributes = /\[(?:aria-label|title|alt)="[\s\S]*?"\](?=\[| > |$)/g;

/** A breadcrumb's strings through `scrubStrings`, and an element without its labels. */
const scrubBreadcrumb = (breadcrumb: Breadcrumb): Breadcrumb => {
  scrubStrings(breadcrumb);
  if (breadcrumb.category?.startsWith('ui.') && breadcrumb.message) breadcrumb.message = breadcrumb.message.replace(labelAttributes, '');
  return breadcrumb;
};

/** The host name a URL names, without its port; empty for no URL, such as an empty `document.referrer`. */
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/** A host name a record may carry. */
const plainHost = /^[A-Za-z0-9.-]{1,253}$/;

/** A campaign value a record may carry: short and plain, so an address or free text stays in the browser. */
const plainCampaign = /^[A-Za-z0-9._~+-]{1,100}$/;

/**
 * Where a page load came from, which its first page view carries: the referring site's host name and the link's
 * campaign. A referrer on the page's own host is a reload or a link inside the app, and counts as none.
 */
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

/**
 * Sums the time the page is visible and, each time it hides, sends the sum in seconds as the session's duration. No
 * update the SDK sends of its own carries one: the session starts ignoring its duration.
 */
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
    // An update says when it was sent, as the SDK's own updates do.
    session.timestamp = Date.now() / 1000;
    captureSession();
  });
};

/** What the page load's first page view adds, read before the router rewrites the address; undefined once it is sent. */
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
      // One session per page load, the default since version 11, named so a later default cannot change it.
      browserSessionIntegration({ lifecycle: 'page' }),
      // A trace per page load and per navigation, and its headers on every API request. No span is sent: no sample rate.
      browserTracingCoreIntegration(),
      fetchTracingIntegration(),
    ],
    // The authorization server too: the consent page's requests go there.
    tracePropagationTargets: [appConfig.backendUrl, appConfig.oauthUrl].map((url) => new RegExp(`^${escapeRegExp(url)}(/|$)`)),
    propagateTraceparent: true,
    // No address is inferred and no cookie read; the user is the id `identify` sets.
    dataCollection: { userInfo: false, cookies: false },
    // A failed API response is the server's error, which the server reports; the trace ties this page to it.
    beforeSend: (event, hint) => (hint.originalException instanceof ApiError ? null : scrubStrings(event)),
    // The app's own console output stays in the page, but for its warnings and errors, which precede a failure.
    beforeBreadcrumb: (breadcrumb) =>
      breadcrumb.category === 'console' && breadcrumb.level !== 'warning' && breadcrumb.level !== 'error' ? null : scrubBreadcrumb(breadcrumb),
  });

  // The backend's request span records the page's session, and the SDK adds its own entries after it.
  client.interceptors.request.use((request) => {
    setSessionBaggage(request.headers);
    return request;
  });

  // Every log record names the page load's session, as every API request does.
  const sessionId = pageSessionId();
  if (sessionId) setAttribute('session.id', sessionId);
  arrival = arrivalOf(document.referrer, window.location);
  trackVisibleTime();
}

/** A page view's name, as the record's body and its `event.name`: a monitor knows the record by the attribute. */
const pageViewEvent = 'page.viewed';

/**
 * Sends a `page.viewed` log record each time the router resolves a new path: the route's pattern and the boundary of
 * its layout, never the address. An address no route matches and a route that answers not found send none.
 */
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

/**
 * Reports an ok API response the SDK refused because it does not match the spec: a handler bug, or an older client
 * meeting a newer server. This is its one trace: the global query error handler shows only network errors and ApiErrors.
 */
export const reportRejectedResponse = (error: unknown, path: string, status: number) => {
  console.error('[api] response does not match the spec', { path, status }, error);
  if (monitoringEnabled) captureException(error, { contexts: { api: { path, status } } });
};

/** The root hook each scope of `main.tsx` comes from, as the event names it. */
const reactHooks = { boundary: 'onCaughtError', uncaught: 'onUncaughtError' } as const;

/**
 * Reports an error a root hook received: a boundary caught it (`boundary`) or none did (`uncaught`). Either is
 * unhandled, and this is the one place that marks it: the page's session then ends unstable. The router's not-found and
 * redirect errors are control flow, which its own components render, and report nothing.
 */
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

/** Reports a failure the app caught and continued from, named by `name`: handled, so the session stays stable. */
export const reportHandledError = (name: string, error: unknown, attributes: CleanSpanAttributes) => {
  if (monitoringEnabled) captureException(error, { tags: { failure: name }, contexts: { failure: attributes } });
};
