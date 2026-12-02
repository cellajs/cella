// @vitest-environment jsdom
import { createMemoryHistory, createRootRoute, createRoute, createRouter, notFound, redirect } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  session: undefined as { sid: string; duration?: number; timestamp: number } | undefined,
  captureException: vi.fn(),
  captureSession: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock('@sentry/browser', () => ({
  browserSessionIntegration: vi.fn(),
  browserTracingCoreIntegration: vi.fn(),
  fetchTracingIntegration: vi.fn(),
  getIsolationScope: () => ({ getSession: () => sentry.session }),
  init: vi.fn(),
  setAttribute: vi.fn(),
  setUser: vi.fn(),
  captureException: sentry.captureException,
  captureSession: sentry.captureSession,
  logger: { info: sentry.logInfo },
}));

// The test mode's config names no DSN: this one turns reporting on, and the mocked SDK sends nothing.
vi.mock('shared/utils/monitoring-dsn', () => ({ monitoringDsn: 'http://public@localhost:9/1' }));

// The build defines the release; the module reads it as it starts the SDK.
vi.stubGlobal('__APP_VERSION__', 'test');

// The page load: visible from its first millisecond, linked from another site with a campaign in its address.
let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
Object.defineProperty(document, 'referrer', { configurable: true, value: 'https://news.example.org/story?id=1' });
window.history.replaceState(null, '', '/items/42?utm_source=newsletter&utm_campaign=winter');
sentry.session = { sid: 'a'.repeat(32), timestamp: 0 };
const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
const { arrivalOf, reportReactError, trackPageViews } = await import('~/lib/monitoring');
clock.mockRestore();

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/**
 * The router's control flow, a bug that shipped: `throw notFound()` in a component reached the root's `onCaughtError`
 * and was reported as a crash.
 */
describe('reportReactError', () => {
  it.each([
    ['notFound()', notFound()],
    ['redirect()', redirect({ to: '/' })],
  ])('reports nothing for the router’s %s', (_name, thrown) => {
    reportReactError('boundary', thrown, null);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('reports a component’s error as unhandled', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reportReactError('boundary', new Error('crash'), null);
    expect(sentry.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ mechanism: expect.objectContaining({ handled: false }) }),
    );
  });
});

// The records a monitor counts page views, pages per session and where visitors came from by, known by `event.name`.
describe('trackPageViews', () => {
  it('sends one record per page with the route pattern and no address, and where the visitor came from on the first', async () => {
    const rootRoute = createRootRoute();
    const publicLayout = createRoute({ getParentRoute: () => rootRoute, id: '_public', staticData: { boundary: 'public' } });
    const itemRoute = createRoute({ getParentRoute: () => publicLayout, path: '/items/$itemId' });
    const routeTree = rootRoute.addChildren([publicLayout.addChildren([itemRoute])]);
    const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/items/42?tab=files'] }) });
    trackPageViews(router);

    await router.load();
    await router.navigate({ href: '/items/7' });
    await router.navigate({ href: '/items/7?tab=files' });
    await router.navigate({ href: '/nothing/here' });

    expect(sentry.logInfo.mock.calls).toEqual([
      [
        'page.viewed',
        {
          'event.name': 'page.viewed',
          'url.template': '/items/$itemId',
          'page.boundary': 'public',
          'page.referrer_host': 'news.example.org',
          'utm.source': 'newsletter',
          'utm.campaign': 'winter',
        },
      ],
      ['page.viewed', { 'event.name': 'page.viewed', 'url.template': '/items/$itemId', 'page.boundary': 'public' }],
    ]);
    expect(JSON.stringify(sentry.logInfo.mock.calls)).not.toMatch(/42|\/items\/7|files|story/);
  });
});

// A campaign value or referrer is free text in an address: an email address or a long string must stay in the browser.
describe('arrivalOf', () => {
  it.each([
    [
      'a plain referrer and campaign',
      'https://news.example.org/story?id=1',
      '?utm_source=newsletter&utm_medium=email&utm_campaign=winter-2026',
      { 'page.referrer_host': 'news.example.org', 'utm.source': 'newsletter', 'utm.medium': 'email', 'utm.campaign': 'winter-2026' },
    ],
    ['an email address', '', '?utm_campaign=jane.doe%40example.com', {}],
    ['a long value', '', `?utm_source=${'a'.repeat(101)}`, {}],
    ['a referrer on the own host', 'https://app.example.com/home', '', {}],
  ])('sends only what is plain of %s', (_name, referrer, search, expected) => {
    expect(arrivalOf(referrer, { hostname: 'app.example.com', search })).toEqual(expected);
  });
});

// The session duration a monitor reads: the seconds the page was visible, summed over every time it was shown.
describe('visible time', () => {
  const turn = (state: DocumentVisibilityState, at: number) => {
    vi.spyOn(performance, 'now').mockReturnValue(at);
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('sends the visible seconds as the session duration each time the page hides', () => {
    turn('hidden', 6_000);
    expect(sentry.captureSession).toHaveBeenCalledTimes(1);
    expect(sentry.session?.duration).toBe(5);

    turn('visible', 60_000);
    turn('hidden', 62_500);
    expect(sentry.captureSession).toHaveBeenCalledTimes(2);
    expect(sentry.session?.duration).toBe(7.5);
  });

  it('sends nothing without a session', () => {
    sentry.session = undefined;
    turn('visible', 70_000);
    turn('hidden', 71_000);
    expect(sentry.captureSession).not.toHaveBeenCalled();
  });
});
