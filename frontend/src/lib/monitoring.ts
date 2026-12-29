// review:reviewed by:flipvanhaaren (2026-12-16, 29f1350d)

import {
  addBreadcrumb,
  type Breadcrumb,
  breadcrumbsIntegration,
  browserSessionIntegration,
  browserTracingCoreIntegration,
  captureException,
  captureSession,
  type ErrorEvent,
  fetchTracingIntegration,
  getIsolationScope,
  init,
  logger,
  setAttribute,
  setTag,
  setUser,
} from '@sentry/browser';
import { type AnyRouter, isNotFound, isRedirect } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { redactValues } from 'shared/telemetry/redact';
import type { CleanSpanAttributes } from 'shared/telemetry/tracing';
import { escapeRegExp } from 'shared/utils/escape-regexp';
import { env } from '~/env';
import { ApiError } from '~/lib/api';
import { boundaryOf } from '~/lib/boundary';
import { memoryBoot } from '~/lib/memory-boot';
import { monitoringDsn } from '~/lib/monitoring-dsn';
import { isPageVisible, onPageVisibilityChange, whenPageOpened } from '~/lib/page-visibility';
import { userStore } from '~/modules/user/user-store';
import { settleWithin } from '~/utils/waits';

// Local builds report only when `VITE_MONITORING` is enabled.
const monitoringEnabled = !!monitoringDsn && (appConfig.isDeployed || env.VITE_MONITORING) && !memoryBoot;

/** A page-load session keeps the user it started with. */
const identify = (userId: string | null) => setUser(userId ? { id: userId } : null);

const pageSessionId = (): string | undefined => getIsolationScope().getSession()?.sid;

/** The server records this `baggage` entry on the request's spans; the SDK's own entries follow it. */
export const setPageSessionBaggage = (headers: Headers) => {
  const sessionId = pageSessionId();
  if (sessionId) headers.set('baggage', `session.id=${sessionId}`);
};

/** The API and the authorization server, whose requests carry the page's trace: the consent page's requests go to the second. */
const traceTargets = () => [appConfig.apiUrl, appConfig.oauthUrl].map((url) => new RegExp(`^${escapeRegExp(url)}(/|$)`));

/** Attributes the SDK quotes for a clicked or typed-in element; a label can show a member's name or an address. */
const labelAttributes = /\[(?:aria-label|title|alt)="[\s\S]*?"\](?=\[| > |$)/g;

const withoutLabels = (breadcrumb: Breadcrumb): Breadcrumb => {
  if (breadcrumb.category?.startsWith('ui.') && breadcrumb.message) breadcrumb.message = breadcrumb.message.replace(labelAttributes, '');
  return breadcrumb;
};

/** An address holds an organization's handle and row ids: a report carries the route pattern. */
const withRoutePattern = (event: ErrorEvent): ErrorEvent => {
  const pattern = event.tags?.['url.template']?.toString();
  const url = `${window.location.origin}${pattern ?? ''}`;
  event.transaction = pattern;
  event.request = { url, headers: { 'User-Agent': navigator.userAgent } };
  // An error without a stack gets one frame, with the address as its file.
  for (const { stacktrace } of event.exception?.values ?? [])
    for (const frame of stacktrace?.frames ?? []) if (frame.filename === window.location.href) frame.filename = url;
  return event;
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

const plainHost = /^[A-Za-z0-9.-]{1,253}$/;

// Restrict to short safe characters to keep emails and free text out of telemetry.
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
  let shownAt = isPageVisible() ? performance.now() : undefined;
  onPageVisibilityChange(() => {
    if (isPageVisible()) {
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
  // Set user before `init` so the initial session update includes the signed-in user id.
  let userId = userStore.getState().user?.id ?? null;
  identify(userId);
  userStore.subscribe(({ user }) => {
    if ((user?.id ?? null) === userId) return;
    userId = user?.id ?? null;
    identify(userId);
  });

  init({
    dsn: monitoringDsn,
    release: __APP_VERSION__,
    environment: appConfig.mode,
    integrations: [
      // Explicit page lifecycle to lock in SDK v11 default behavior across upgrades.
      browserSessionIntegration({ lifecycle: 'page' }),
      // Propagates trace headers to API requests without sampling client spans.
      browserTracingCoreIntegration(),
      fetchTracingIntegration(),
      // History breadcrumbs hold addresses: `trackPageViews` adds one per page with the route pattern.
      breadcrumbsIntegration({ history: false }),
    ],
    tracePropagationTargets: traceTargets(),
    propagateTraceparent: true,
    // Disable IP inference, cookies and URL queries; only attach the id set by `identify`.
    dataCollection: { userInfo: false, cookies: false, urlQueryParams: false },
    // Skip `ApiError` because the backend already reports failed responses on the shared trace.
    // Every string is redacted, breadcrumbs included: a URL can sit in any field, and its fragment can carry a handoff or a shared row's link code.
    beforeSend: (event, hint) => (hint.originalException instanceof ApiError ? null : redactValues(withRoutePattern(event))),
    beforeSendLog: (record) => redactValues(record),
    // Keep only warning and error console breadcrumbs.
    beforeBreadcrumb: (breadcrumb) =>
      breadcrumb.category === 'console' && breadcrumb.level !== 'warning' && breadcrumb.level !== 'error' ? null : withoutLabels(breadcrumb),
  });

  // Attach the page session id to every log record.
  const sessionId = pageSessionId();
  if (sessionId) setAttribute('session.id', sessionId);
  arrival = arrivalOf(document.referrer, window.location);
  trackVisibleTime();
}

/** The record's body and its `event.name`; a monitor finds page views by the attribute. */
const pageViewEvent = 'page.viewed';

/** Sends a `page.viewed` record per new path with the route pattern, never the address; a not-found page sends none, and a page loaded ahead waits until it is opened. */
export const trackPageViews = (router: AnyRouter) => {
  if (!monitoringEnabled) return;
  router.subscribe('onResolved', ({ pathChanged }) => {
    if (!pathChanged) return;
    const { matches } = router.state;
    const route = matches.at(-1);
    const notFound = !route || matches.some((match) => match.status === 'notFound' || match._notFound);
    // An error carries the route pattern of the page shown, by which an issue counts pages.
    setTag('url.template', notFound ? undefined : route.fullPath);
    if (notFound) return;
    addBreadcrumb({ category: 'navigation', data: { to: route.fullPath } });
    const boundary = boundaryOf(matches.map((match) => match.staticData));
    void whenPageOpened().then(() => {
      logger.info(pageViewEvent, {
        'event.name': pageViewEvent,
        'url.template': route.fullPath,
        ...(boundary && { 'page.boundary': boundary }),
        ...arrival,
      });
      arrival = undefined;
    });
  });
};

/** Reports an ok response that fails the spec check, with the SDK's issues the user's report leaves out. */
export const reportRejectedResponse = (error: unknown, path: string, status: number) => {
  console.error('[api] response does not match the spec', { path, status }, error);
  if (monitoringEnabled) captureException(error, { contexts: { api: { path, status } } });
};

/** The `main.tsx` root hook behind each scope. */
const reactHooks = { boundary: 'onCaughtError', uncaught: 'onUncaughtError' } as const;

/** Reports a root hook's error as unhandled in either scope, which ends the page's session unstable. */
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
export const captureHandledError = (name: string, error: unknown, attributes: CleanSpanAttributes = {}) => {
  if (monitoringEnabled) captureException(error, { tags: { failure: name }, contexts: { failure: attributes } });
};

export const reportNoResponse = (step: string, ms: number): void => {
  console.warn(`[${step}] No response within ${ms} ms`);
  captureHandledError('no_response', new Error(`${step} did not respond within ${ms} ms`), { step });
};

/** Never rejects: resolves true only when the step succeeds within `ms`. */
export const settleOrReport = async (step: string, ms: number, promise: Promise<unknown>): Promise<boolean> => {
  const succeeded = promise.then(
    () => true,
    (error) => {
      console.error(`[${step}]`, error);
      return false;
    },
  );
  if (await settleWithin(ms, succeeded)) return succeeded;
  reportNoResponse(step, ms);
  return false;
};
