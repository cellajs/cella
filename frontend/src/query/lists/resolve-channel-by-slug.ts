// review:unreviewed

import { type DefaultError, onlineManager, type QueryExecuteOptions, type QueryKey } from '@tanstack/react-query';
import { notFound, redirect } from '@tanstack/react-router';
import i18n from 'i18next';
import { isUuid } from 'shared/utils/entity-id';
import { toaster } from '~/modules/common/toaster/toaster';
import { writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { queryClient } from '~/query/query-client';
import type { RouteCause } from '~/routes/-router-instance';

interface ResolvedChannel {
  id: string;
  slug: string;
  tenantId: string;
}

interface ResolveChannelBySlugConfig<T extends ResolvedChannel, TParams extends Record<string, string>, TQueryKey extends QueryKey> {
  params: TParams;
  /** The param that holds the channel's id or slug, rewritten to the slug once the channel resolves. */
  slugParam: keyof TParams;
  /** Finds the entity by id or lowercase slug in a list or a detail of the cache. */
  findInCache: (idOrSlug: string) => T | undefined;
  detailQueryOptions: (id: string, tenantId: string) => QueryExecuteOptions<T, DefaultError, T, T, TQueryKey>;
  /** The tenant of an id no cache entry holds, null when unknown: the param then resolves to nothing. */
  tenantIdOf: (id: string) => string | null;
  /** Called only when the cache holds no such entity and the param is not an id. */
  fetchBySlug: (slug: string) => Promise<T | undefined>;
  /** The router's: `enter` refetches a stale cached entry in the background, and an entry this call primed refetches on any cause. */
  cause: RouteCause;
}

/** Rewrites the URL to the resolved channel's slug. A param that resolves to nothing throws `notFound()` online and redirects to /home offline. */
export async function resolveChannelBySlug<T extends ResolvedChannel, TParams extends Record<string, string>, TQueryKey extends QueryKey>(
  config: ResolveChannelBySlugConfig<T, TParams, TQueryKey>,
): Promise<T> {
  const { params, slugParam, findInCache, detailQueryOptions, tenantIdOf, fetchBySlug, cause } = config;

  const idOrSlug = params[slugParam].toLowerCase();
  const isOnline = onlineManager.isOnline();

  const cached = findInCache(idOrSlug);

  let entity: T | null = null;

  if (cached) {
    const options = detailQueryOptions(cached.id, cached.tenantId);

    // Primes the detail for an instant read, dated never fetched: a list row lacks the detail's counts.
    const primed = !queryClient.getQueryData(options.queryKey);
    if (primed) writeKeepingInvalidated<T>(options.queryKey, () => cached, { updatedAt: 0 });

    // Static read returns the primed detail immediately without firing a network request.
    const read = await queryClient.query({ ...options, staleTime: 'static' });
    // Refetch if the list row and cached detail disagree on slug after a rename.
    const slugsDisagree = isOnline && read.slug !== cached.slug;
    entity = slugsDisagree ? await queryClient.query({ ...options, staleTime: 0 }) : read;
    // Background refetch runs online only so offline boots do not transition the detail to error.
    if (!slugsDisagree && (cause === 'enter' || primed) && isOnline) void queryClient.query(options).catch(() => {});
  } else if (isOnline && isUuid(idOrSlug)) {
    // ID links can reference a channel not present in any cached list.
    const tenantId = tenantIdOf(idOrSlug);
    if (tenantId) entity = await queryClient.query(detailQueryOptions(idOrSlug, tenantId));
  } else if (isOnline) {
    // Route through the query cache for error handling without leaving a slug-keyed entry cached.
    const queryFn = async () => (await fetchBySlug(idOrSlug)) ?? null;
    const fetched = await queryClient.query({ queryKey: ['slug-fetch', crypto.randomUUID()], queryFn, gcTime: 0 });
    if (fetched) writeKeepingInvalidated<T>(detailQueryOptions(fetched.id, fetched.tenantId).queryKey, () => fetched);
    entity = fetched;
  }

  if (!entity) {
    if (onlineManager.isOnline()) throw notFound();
    toaster.warning(i18n.t('c:offline_cache_miss.text'));
    throw redirect({ to: '/home', replace: true });
  }

  // `to: '.'` resolves against the pending location: a layout's redirect keeps the path below the layout.
  if (params[slugParam] !== entity.slug) {
    throw redirect({ to: '.', params: { ...params, [slugParam]: entity.slug }, search: true, hash: true, replace: true });
  }

  return entity;
}
