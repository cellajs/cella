// @vitest-environment jsdom
import type { BrowserOptions } from '@sentry/browser';
import { dehydrate, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Attachment } from 'sdk';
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
// The test mode's config names no DSN: this one turns reporting on, and the transport above sends nothing.
vi.mock('shared/monitoring-dsn', () => ({ monitoringDsn: 'http://public@localhost:9/1' }));
vi.stubGlobal('__APP_VERSION__', 'test');

const gleap = vi.hoisted(() => ({ initialize: vi.fn(), showFeedbackButton: vi.fn(), destroy: vi.fn() }));
vi.mock('gleap', () => ({ default: gleap }));

const file = { id: '01970000-0000-7000-8000-0000000000aa', name: 'Plan', filename: 'plan.png', contentType: 'image/png', size: 1024 };
const memberCode = '3h8d0s1k2l9q';
const sdk = vi.hoisted(() => ({
  openAttachmentShare: vi.fn(async () => ({ ...file, convertedContentType: null, variants: ['original'] })),
  presignAttachmentShareUrls: vi.fn(async () => ({
    results: [{ attachmentId: file.id, variant: 'original', url: 'https://files.test/plan.png?X-Amz-Signature=abc' }],
    rejectedIds: [],
  })),
  shareAttachment: vi.fn(),
}));
vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), ...sdk }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const code = '7q2xk9m4p8wz';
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

/**
 * A share code is a bearer secret: whoever holds it reads the row. A code kept in a query or mutation, the stored cache, a
 * monitoring report or a third-party script would hand it to whoever reads the device's storage, the reports or the
 * script's servers.
 */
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
    expect(reads.open).toContainEqual([expect.objectContaining({ body: { shareCode: code } })]);
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
    expect(cachedText()).not.toContain(code);

    // A navigation the SDK records, then an error with no stack that no handler caught: the SDK names the page as its file.
    window.history.pushState(null, '', pageUrl);
    const error = new Error('Failed in an inline script');
    error.stack = '';
    window.onerror?.(error.message, window.location.href, 1, 1, error);

    type SentItem = [{ type: string }, { exception?: { values: { stacktrace?: { frames: { filename?: string }[] } }[] } }];
    const sentItems = (): SentItem[] => JSON.parse(JSON.stringify(sentry.sent)).flatMap(([, items]: [unknown, SentItem[]]) => items);
    await vi.waitFor(() => expect(sentItems().some(([{ type }]) => type === 'event')).toBe(true));

    const [, event] = sentItems().find(([{ type }]) => type === 'event') ?? [];
    expect(event?.exception?.values[0].stacktrace?.frames[0].filename).toBe(`${window.location.origin}${pagePath}#code=[REDACTED]`);
    expect(reads.logged).toContainEqual(['page.viewed', expect.objectContaining({ 'url.template': '/share/$tenantId/$entityType' })]);
    expect(JSON.stringify([sentry.sent, reads.logged])).not.toContain(code);
  });

  it('starts no support widget on the share page when the device comes back online', async () => {
    // Loaded on an earlier page of this tab.
    await import('~/modules/common/gleap-support');
    gleap.initialize.mockClear();

    act(() => onlineManager.setOnline(false));
    act(() => onlineManager.setOnline(true));

    expect(gleap.initialize).not.toHaveBeenCalled();
  });

  it("keeps a member's link in no cache once the share settled and its control closed", async () => {
    const { attachmentQueryKeys } = await import('~/modules/attachment/query');
    const { openShareAttachmentDialog } = await import('~/modules/attachment/share-attachment');
    const { dialoger } = await import('~/modules/common/dialoger/use-dialoger');

    // A partial row: the share control reads its ids, its mark and its version.
    const row = {
      ...file,
      entityType: 'attachment',
      tenantId: 'tn8k2q',
      organizationId: '01970000-0000-7000-8000-0000000000bb',
      shared: false,
      shareEndsAt: null,
      updatedAt: '2026-12-01T10:00:00.000Z',
    } as Attachment;
    queryClient.setQueryData(attachmentQueryKeys.detail.byId(row.id), row);
    sdk.shareAttachment.mockResolvedValue({
      link: `https://links.test/${memberCode}`,
      attachment: { ...row, shared: true, updatedAt: '2026-12-01T10:01:00.000Z' },
    });

    openShareAttachmentDialog(row, { current: null });
    const [{ content }] = dialoger.getState().dialogs;
    const container = document.createElement('div');
    const control = createRoot(container);
    await act(async () => control.render(<QueryClientProvider client={queryClient}>{content}</QueryClientProvider>));

    await act(async () => container.querySelector('button')?.click());
    await vi.waitFor(() => expect(container.querySelector('input[readonly]')?.getAttribute('value')).toContain(memberCode));
    expect(cachedText()).toContain(memberCode);

    act(() => control.unmount());
    act(() => dialoger.getState().remove());
    await vi.waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0));
    expect(cachedText()).not.toContain(memberCode);
  });
});
