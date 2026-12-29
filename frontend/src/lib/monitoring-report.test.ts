// review:unreviewed

// @vitest-environment jsdom
import { type BrowserOptions, flush } from '@sentry/browser';
import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { expect, it, vi } from 'vitest';

const sent = vi.hoisted((): string[] => []);

// The real SDK with the options of `monitoring.ts`: only the transport is replaced, by one that keeps the envelopes.
vi.mock('@sentry/browser', async (importActual) => {
  const sdk = await importActual<typeof import('@sentry/browser')>();
  const transport: typeof sdk.makeFetchTransport = (options) =>
    sdk.createTransport(options, async ({ body }) => {
      sent.push(String(body));
      return { statusCode: 200 };
    });
  return { ...sdk, init: (options: BrowserOptions) => sdk.init({ ...options, transport }) };
});
vi.mock('~/lib/monitoring-dsn', () => ({ monitoringDsn: 'http://public@localhost:9/1' }));
vi.stubEnv('VITE_MONITORING', 'true');

/** A bug that shipped: a report held the page's address in its request, referrer, breadcrumbs and transaction. */
it('reports an error with the route pattern and no address', async () => {
  Object.defineProperty(document, 'referrer', { configurable: true, value: 'https://lms.example.org/course-42' });
  window.history.replaceState(null, '', '/acme-school/items/row-0193?q=jane');
  const { captureHandledError, trackPageViews } = await import('~/lib/monitoring');
  const rootRoute = createRootRoute();
  const itemRoute = createRoute({ getParentRoute: () => rootRoute, path: '/$slug/items/$itemId' });
  const router = createRouter({ routeTree: rootRoute.addChildren([itemRoute]) });
  trackPageViews(router);
  await router.load();
  await router.navigate({ href: '/acme-school/items/row-0194?q=jane' });

  captureHandledError('test', new Error('crash'));
  // An error without a stack: the SDK gives it one frame, with the address as its file.
  window.dispatchEvent(new ErrorEvent('error', { message: 'stackless' }));
  await flush(1000);

  const report = sent.join('\n');
  const pattern = '/$slug/items/$itemId';
  expect(report).not.toMatch(/acme-school|row-019|jane|course-42/);
  expect(report).toContain(`"transaction":"${pattern}"`);
  expect(report).toContain(`"data":{"to":"${pattern}"}`);
  expect(report).toContain(
    `"request":${JSON.stringify({ url: `${window.location.origin}${pattern}`, headers: { 'User-Agent': navigator.userAgent } })}`,
  );
});
