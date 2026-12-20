// review:unreviewed

import { type DefaultError, onlineManager, type QueryExecuteOptions, type QueryKey } from '@tanstack/react-query';
import { redirect } from '@tanstack/react-router';
import i18n from 'i18next';
import { isUuid } from 'shared/utils/entity-id';
import { toaster } from '~/modules/common/toaster/toaster';
import { writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { queryClient } from '~/query/query-client';
import type { RouteCause } from '~/routes/-router-instance';

interface ResolveChannelBySlugConfig<T extends { id: string; slug: string }, TParams extends Record<string, string>, TQueryKey extends QueryKey> {
  params: TParams;
  /** The param that holds the channel's id or slug, rewritten to the slug once the channel resolves. */
  slugParam: keyof TParams;
  tenantId: string;
  /** Finds the entity in a list or a detail of the cache. */
  findInCache: (idOrSlug: string, tenantId: string) => T | undefined;
  detailQueryOptions: (id: string) => QueryExecuteOptions<T, DefaultError, T, T, TQueryKey>;
  /** Called only when the cache holds no such entity and the param is not an id. */
  fetchBySlug: () => Promise<T>;
  /** The router's: `enter` refetches a stale cached entry in the background, and an entry this call primed refetches on any cause. */
  cause: RouteCause;
}

/** Rewrites the URL to the resolved channel's slug, and redirects to /home when the param resolves to nothing. */
export async function resolveChannelBySlug<
  T extends { id: string; slug: string },
  TParams extends Record<string, string>,
  TQueryKey extends QueryKey,
>(config: ResolveChannelBySlugConfig<T, TParams, TQueryKey>): Promise<T> {
  const { params, slugParam, tenantId, findInCache, detailQueryOptions, fetchBySlug, cause } = config;

  const idOrSlug = params[slugParam];
  const isOnline = onlineManager.isOnline();

  const cached = findInCache(idOrSlug, tenantId);

  let entity: T | undefined;

  if (cached) {
    const options = detailQueryOptions(cached.id);

    // Primes the detail for an instant read, dated never fetched: a list row lacks the detail's counts.
    const primed = !queryClient.getQueryData(options.queryKey);
    if (primed) writeKeepingInvalidated<T>(options.queryKey, () => cached, { updatedAt: 0 });

    // Offline too, a static read answers the primed detail without running its query
    const read = await queryClient.query({ ...options, staleTime: 'static' });
    // The list row and the cached detail can name two slugs after a rename: the server's row decides.
    const slugsDisagree = isOnline && read.slug !== cached.slug;
    entity = slugsDisagree ? await queryClient.query({ ...options, staleTime: 0 }) : read;
    // The plain `query(options)` refetch runs online only: offline, it would leave the detail query in an error state.
    if (!slugsDisagree && (cause === 'enter' || primed) && isOnline) void queryClient.query(options).catch(() => {});
  } else if (isOnline && isUuid(idOrSlug)) {
    // A link by id may name a channel no list holds yet
    entity = await queryClient.query(detailQueryOptions(idOrSlug));
  } else if (isOnline) {
    // Runs through the query cache for its error handling, and leaves no slug-keyed entry behind.
    const fetched = await queryClient.query({ queryKey: ['slug-fetch', crypto.randomUUID()], queryFn: fetchBySlug, gcTime: 0 });
    writeKeepingInvalidated<T>(detailQueryOptions(fetched.id).queryKey, () => fetched);
    entity = fetched;
  }

  if (entity == null) {
    if (!onlineManager.isOnline()) toaster.warning(i18n.t('c:offline_cache_miss.text'));
    throw redirect({ to: '/home', replace: true });
  }

  // `to: '.'` resolves against the pending location: a layout's redirect keeps the path below the layout.
  if (params[slugParam] !== entity.slug) {
    throw redirect({ to: '.', params: { ...params, [slugParam]: entity.slug }, search: true, hash: true, replace: true });
  }

  return entity;
}
