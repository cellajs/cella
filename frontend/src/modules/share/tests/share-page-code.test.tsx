// @vitest-environment jsdom
import { dehydrate, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ init: vi.fn(), logInfo: vi.fn() }));
vi.mock('@sentry/browser', () => ({
  browserSessionIntegration: vi.fn(),
  browserTracingCoreIntegration: vi.fn(),
  fetchTracingIntegration: vi.fn(),
  getIsolationScope: () => ({ getSession: () => undefined }),
  init: sentry.init,
  setAttribute: vi.fn(),
  setUser: vi.fn(),
  captureException: vi.fn(),
  captureSession: vi.fn(),
  logger: { info: sentry.logInfo },
}));
// The test mode's config names no DSN: this one turns reporting on, and the mocked SDK sends nothing.
vi.mock('shared/monitoring-dsn', () => ({ monitoringDsn: 'http://public@localhost:9/1' }));
vi.stubGlobal('__APP_VERSION__', 'test');

const file = { id: '01970000-0000-7000-8000-0000000000aa', name: 'Plan', filename: 'plan.png', contentType: 'image/png', size: 1024 };
const sdk = vi.hoisted(() => ({
  openAttachmentShare: vi.fn(async () => ({ ...file, convertedContentType: null, variants: ['original'] })),
  presignAttachmentShareUrls: vi.fn(async () => ({
    results: [{ attachmentId: file.id, variant: 'original', url: 'https://files.test/plan.png?X-Amz-Signature=abc' }],
    rejectedIds: [],
  })),
}));
vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), ...sdk }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const code = '7q2xk9m4p8wz';
const pageUrl = `/share/tn8k2q/attachment#code=${code}`;
window.history.replaceState(null, '', pageUrl);

const { trackPageViews } = await import('~/lib/monitoring');
// Read now: the runner clears mock calls before each test.
const [{ beforeSend, beforeBreadcrumb }] = sentry.init.mock.calls[0];
await import('~/modules/attachment/attachment-module');
const { SharePage } = await import('~/modules/share/route-components');
const { queryClient } = await import('~/query/query-client');

/**
 * A share code is a bearer secret: whoever holds it reads the row. After a share page's read, a code kept in a query key,
 * the stored cache or a monitoring report would hand it to whoever reads the device's storage or the reports.
 */
describe('share page', () => {
  it('keeps the code out of query keys, the dehydrated cache and what monitoring sends', async () => {
    const rootRoute = createRootRoute();
    const shareRoute = createRoute({ getParentRoute: () => rootRoute, path: '/share/$tenantId/$entityType', component: SharePage });
    const router = createRouter({ routeTree: rootRoute.addChildren([shareRoute]), history: createMemoryHistory({ initialEntries: [pageUrl] }) });
    trackPageViews(router);

    const root = createRoot(document.createElement('div'));
    await act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(sdk.presignAttachmentShareUrls).toHaveBeenCalled());
    expect(sdk.openAttachmentShare).toHaveBeenCalledWith(expect.objectContaining({ body: { shareCode: code } }));

    const keys = queryClient
      .getQueryCache()
      .getAll()
      .map(({ queryKey }) => queryKey);
    expect(keys.some((key) => key[0] === 'share')).toBe(true);
    expect(JSON.stringify(keys)).not.toContain(code);
    const everything = dehydrate(queryClient, { shouldDehydrateQuery: () => true, shouldDehydrateMutation: () => true });
    expect(JSON.stringify(everything)).not.toContain(code);

    // What the SDK would send from this page: an error event with the page's address, and the breadcrumbs before it.
    expect(window.location.href).toContain(code);
    const event = beforeSend(
      { request: { url: window.location.href, headers: { Referer: window.location.href } } },
      { originalException: new Error() },
    );
    const breadcrumbs = [
      { category: 'navigation', data: { from: '/', to: pageUrl } },
      { category: 'fetch', data: { url: window.location.href } },
    ].map((breadcrumb) => beforeBreadcrumb(breadcrumb));
    expect(sentry.logInfo).toHaveBeenCalledWith('page.viewed', expect.objectContaining({ 'url.template': '/share/$tenantId/$entityType' }));
    expect(JSON.stringify([event, breadcrumbs, sentry.logInfo.mock.calls])).not.toContain(code);

    act(() => root.unmount());
  });
});
