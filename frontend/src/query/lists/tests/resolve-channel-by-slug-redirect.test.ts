// review:unreviewed

// @vitest-environment jsdom
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';
import { resolveChannelBySlug } from '~/query/lists/resolve-channel-by-slug';

const organization = { id: 'org-1', slug: 'acme', tenantId: 'ten-1' };

/** A layout that resolves its param from an id, like the organization layout above a channel page. */
function createTestRouter(url: string) {
  const rootRoute = createRootRoute();
  const layoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/@{$organizationSlug}',
    beforeLoad: ({ params, cause }) =>
      resolveChannelBySlug({
        params,
        slugParam: 'organizationSlug',
        findInCache: () => organization,
        detailQueryOptions: (id) => ({ queryKey: ['organization', 'detail', id], queryFn: async () => organization }),
        tenantIdOf: () => 'ten-1',
        fetchBySlug: async () => organization,
        cause,
      }),
  });
  const layoutIndexRoute = createRoute({ getParentRoute: () => layoutRoute, path: '/' });
  const pageRoute = createRoute({
    getParentRoute: () => layoutRoute,
    path: '/project/$slug',
    validateSearch: (search: Record<string, unknown>) => ({ open: search.open as string | undefined }),
  });
  const routeTree = rootRoute.addChildren([layoutRoute.addChildren([layoutIndexRoute, pageRoute])]);
  return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [url] }) });
}

describe('resolveChannelBySlug in a layout', () => {
  it('rewrites the layout param to the slug and keeps the page below it, with its param, search and hash', async () => {
    const router = createTestRouter('/@org-1/project/p-1?open=t1#pt');
    await router.load();
    await vi.waitFor(() => expect(router.state.status).toBe('idle'));

    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/@acme/project/p-1'));
    expect(router.state.location.search).toEqual({ open: 't1' });
    expect(router.state.location.hash).toBe('pt');
    // Replaced, so back does not return to the id URL.
    expect(router.history.length).toBe(1);
  });
});
