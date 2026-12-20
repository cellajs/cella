// review:unreviewed

// @vitest-environment jsdom
import type { BrowserOptions } from '@sentry/browser';
import { dehydrate, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ sent: [] as unknown[], logInfo: vi.fn() }));
// The SDK as the page runs it, with a transport that keeps what it would send.
vi.mock('@sentry/browser', async (importOriginal) => {
  const real = await importOriginal<typeof import('@sentry/browser')>();
  return {
    ...real,
    init: (options: BrowserOptions) =>
      real.init({
        ...options,
        transport: () => ({
          send: async (envelope) => {
            sentry.sent.push(envelope);
            return {};
          },
          flush: async () => true,
        }),
      }),
    logger: { ...real.logger, info: sentry.logInfo },
  };
});
// The test config names no DSN: this one and the flag turn reporting on, and the transport above sends nothing.
vi.mock('shared/monitoring-dsn', () => ({ monitoringDsn: 'http://public@localhost:9/1' }));
vi.stubEnv('VITE_MONITORING', 'true');
vi.stubGlobal('__APP_VERSION__', 'test');

const gleap = vi.hoisted(() => ({ initialize: vi.fn(), showFeedbackButton: vi.fn(), destroy: vi.fn() }));
vi.mock('gleap', () => ({ default: gleap }));

const file = { id: '01970000-0000-7000-8000-0000000000aa', name: 'Plan', filename: 'plan.png', contentType: 'image/png', size: 1024 };
const sdk = vi.hoisted(() => ({
  openAttachmentShare: vi.fn(async () => ({ ...file, convertedContentType: null, variants: ['original'] })),
  presignAttachmentShareUrls: vi.fn(async () => ({
    results: [{ attachmentId: file.id, variant: 'original', url: 'https://files.test/plan.png?X-Amz-Signature=abc' }],
    refusedIds: [],
  })),
}));
vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), ...sdk }));

const code = '7q2xk9m4p8wz3h';
const pagePath = '/share/tn8k2q/attachment';
const pageUrl = `${pagePath}#code=${code}`;
window.history.replaceState(null, '', pageUrl);

const { trackPageViews } = await import('~/lib/monitoring');
await import('~/modules/attachment/attachment-module');
const { SharePage } = await import('~/modules/share/route-components');
const { queryClient } = await import('~/query/query-client');

/** Everything a query or mutation holds and what the persister would store, as text. */
const cachedText = () =>
  JSON.stringify([
    queryClient
      .getQueryCache()
      .getAll()
      .map(({ queryKey, state }) => [queryKey, state.data]),
    queryClient
      .getMutationCache()
      .getAll()
      .map(({ state }) => state),
    dehydrate(queryClient, { shouldDehydrateQuery: () => true, shouldDehydrateMutation: () => true }),
  ]);

/** A shared row's link code opens it to whoever holds it: the visitor's page gives it to no cache, monitoring report or third-party script. */
describe('share page', () => {
  const root = createRoot(document.createElement('div'));
  // Read in `beforeAll`: the runner clears mock calls before each test.
  let reads: { open: unknown[][]; logged: unknown[][] };

  beforeAll(async () => {
    const rootRoute = createRootRoute();
    const shareRoute = createRoute({ getParentRoute: () => rootRoute, path: '/share/$tenantId/$entityType', component: SharePage });
    const router = createRouter({ routeTree: rootRoute.addChildren([shareRoute]), history: createMemoryHistory({ initialEntries: [pageUrl] }) });
    trackPageViews(router);

    await act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(sdk.presignAttachmentShareUrls).toHaveBeenCalled());
    reads = { open: sdk.openAttachmentShare.mock.calls, logged: sentry.logInfo.mock.calls };
  });

  afterAll(() => act(() => root.unmount()));

  it('keeps the code out of the caches and out of what monitoring sends for an uncaught error without a stack', async () => {
    expect(reads.open).toContainEqual([expect.objectContaining({ body: { linkCode: code } })]);
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
    expect(cachedText()).not.toContain(code);

    // An uncaught error without a stack after a recorded navigation: the SDK names the page as its file.
    window.history.pushState(null, '', pageUrl);
    const error = new Error('Failed in an inline script');
    error.stack = '';
    window.dispatchEvent(new ErrorEvent('error', { message: error.message, filename: window.location.href, lineno: 1, colno: 1, error }));

    type SentItem = [{ type: string }, { exception?: { values: { stacktrace?: { frames: { filename?: string }[] } }[] } }];
    const sentItems = (): SentItem[] => (JSON.parse(JSON.stringify(sentry.sent)) as [unknown, SentItem[]][]).flatMap(([, items]) => items);
    await vi.waitFor(() => expect(sentItems().some(([{ type }]) => type === 'event')).toBe(true));

    const [, event] = sentItems().find(([{ type }]) => type === 'event') ?? [];
    expect(event?.exception?.values[0].stacktrace?.frames[0].filename).toBe(`${window.location.origin}${pagePath}#code=[REDACTED]`);
    expect(reads.logged).toContainEqual(['page.viewed', expect.objectContaining({ 'url.template': '/share/$tenantId/$entityType' })]);
    expect(JSON.stringify([sentry.sent, reads.logged])).not.toContain(code);
  });

  it('starts no support widget on the share page when the device comes back online', async () => {
    // Loaded on an earlier page of this browser tab.
    await import('~/modules/common/chat-support/gleap-support');
    gleap.initialize.mockClear();

    act(() => onlineManager.setOnline(false));
    act(() => onlineManager.setOnline(true));

    expect(gleap.initialize).not.toHaveBeenCalled();
  });
});
