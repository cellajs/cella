// review:unreviewed

import '~/query/tests/query-client-env';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({ redirect: (to: unknown) => ({ redirect: to }), notFound: () => ({ notFound: true }) }));

const { queryClient } = await import('~/query/query-client');
const { resolveChannelBySlug } = await import('~/query/lists/resolve-channel-by-slug');

interface Channel {
  id: string;
  slug: string;
  tenantId: string;
  included?: { counts?: { membership: { pending: number } } };
}

const detailKey = (id: string) => ['organization', 'detail', id] as const;
const listRow: Channel = { id: 'org-1', slug: 'acme', tenantId: 'ten-1' };
const stored: Channel = { ...listRow, included: { counts: { membership: { pending: 3 } } } };

/** Resolves `acme` as a route does on entry; cause `stay` acts as a param change within the route. */
const resolveOnEnter = (
  fetchDetail: () => Promise<Channel>,
  cause: 'enter' | 'stay' = 'enter',
  findInCache: () => Channel | undefined = () => listRow,
) =>
  resolveChannelBySlug({
    params: { organizationSlug: 'acme' },
    slugParam: 'organizationSlug',
    findInCache,
    detailQueryOptions: (id) => ({ queryKey: detailKey(id), queryFn: fetchDetail }),
    tenantIdOf: () => 'ten-1',
    fetchBySlug: fetchDetail,
    cause,
  });

describe('resolveChannelBySlug', () => {
  afterEach(() => queryClient.clear());

  it('fetches the detail behind a list row it resolved from, on entering the route and on a param change within it, since a list row is no detail', async () => {
    for (const cause of ['enter', 'stay'] as const) {
      queryClient.clear();
      const fetchDetail = vi.fn(async () => stored);

      // The navigation resolves with the list row, without waiting for the fetch.
      expect(await resolveOnEnter(fetchDetail, cause)).toEqual(listRow);

      await vi.waitFor(() => expect(queryClient.getQueryData(detailKey('org-1'))).toEqual(stored));
      expect(fetchDetail).toHaveBeenCalledTimes(1);
    }
  });

  it('asks the server before it rewrites the URL when the list row that matched it and the cached detail name two slugs', async () => {
    // Another session renamed the channel: the list and the URL hold the new slug, and the detail holds the old one.
    queryClient.setQueryData(detailKey('org-1'), { ...stored, slug: 'acme-before-rename' });
    const fetchDetail = vi.fn(async () => stored);

    expect(await resolveOnEnter(fetchDetail)).toEqual(stored);
  });

  it('fetches by slug when no row is cached, and caches the answer under the key of its detail query', async () => {
    const fetchBySlug = vi.fn(async () => stored);

    expect(await resolveOnEnter(fetchBySlug, 'enter', () => undefined)).toEqual(stored);
    expect(queryClient.getQueryData(detailKey('org-1'))).toEqual(stored);
    expect(fetchBySlug).toHaveBeenCalledTimes(1);
  });

  it('reads the detail by id when the param is an entity id no list holds, as a notification link or an accepted invitation travels', async () => {
    const id = '019a1cb2-b564-7e5d-8bda-ee011fde4f51';
    const joined: Channel = { id, slug: 'joined', tenantId: 'ten-1' };
    const fetchDetail = vi.fn(async () => joined);
    const fetchBySlug = vi.fn(async () => joined);

    const resolving = resolveChannelBySlug({
      params: { organizationSlug: id },
      slugParam: 'organizationSlug',
      findInCache: () => undefined,
      detailQueryOptions: () => ({ queryKey: detailKey(id), queryFn: fetchDetail }),
      tenantIdOf: () => 'ten-1',
      fetchBySlug,
      cause: 'enter',
    });

    // Resolved by id, the URL is rewritten to the slug the detail names
    await expect(resolving).rejects.toMatchObject({ redirect: { params: { organizationSlug: 'joined' }, replace: true } });
    expect(queryClient.getQueryData(detailKey(id))).toEqual(joined);
    expect(fetchDetail).toHaveBeenCalledTimes(1);
    expect(fetchBySlug).not.toHaveBeenCalled();
  });
});
