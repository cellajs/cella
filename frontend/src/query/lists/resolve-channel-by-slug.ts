// review:unreviewed

import { type DefaultError, onlineManager, type QueryExecuteOptions, type QueryKey } from '@tanstack/react-query';
import { notFound, redirect } from '@tanstack/react-router';
import type { ChannelEntityType } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { queryClient } from '~/query/query-client';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { RouteCause } from '~/routes/-router-instance';

interface ResolvedChannel {
  id: string;
  slug: string;
}

interface ResolveChannelBySlugConfig<T extends ResolvedChannel, TParams extends Record<string, string>, TQueryKey extends QueryKey> {
  params: TParams;
  /** The param that holds the channel's id or slug, rewritten to the slug once the channel resolves. */
  slugParam: keyof TParams;
  /** Finds the entity by id or lowercase slug in a list or a detail of the cache. */
  findInCache: (idOrSlug: string) => T | undefined;
  detailQueryOptions: (id: string) => QueryExecuteOptions<T, DefaultError, T, T, TQueryKey>;
  /** Called only when the cache holds no such entity and the param is not an id. */
  fetchBySlug: (slug: string) => Promise<T | undefined>;
  /** The router's: `enter` refetches a stale cached entry in the background, and an entry this call primed refetches on any cause. */
  cause: RouteCause;
}

/** Rewrites the URL to the resolved channel's slug. A param that resolves to nothing throws `notFound()` online and redirects to /home offline. */
export async function resolveChannelBySlug<T extends ResolvedChannel, TParams extends Record<string, string>, TQueryKey extends QueryKey>(
  config: ResolveChannelBySlugConfig<T, TParams, TQueryKey>,
): Promise<T> {
  const { params, slugParam, findInCache, detailQueryOptions, fetchBySlug, cause } = config;

  const idOrSlug = params[slugParam].toLowerCase();
  const isOnline = onlineManager.isOnline();

  const cached = findInCache(idOrSlug);

  let entity: T | null = null;

  if (cached) {
    const options = detailQueryOptions(cached.id);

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
    // ID links can reference a channel not present in any cached list. The route's error component shows a failure.
    const options = detailQueryOptions(idOrSlug);
    entity = await queryClient.query({ ...options, meta: inPlaceErrorMeta(options.meta) });
  } else if (isOnline) {
    // Route through the query cache for error handling without leaving a slug-keyed entry cached.
    const queryFn = async () => (await fetchBySlug(idOrSlug)) ?? null;
    const fetched = await queryClient.query({ queryKey: ['slug-fetch', crypto.randomUUID()], queryFn, gcTime: 0, meta: inPlaceErrorMeta() });
    if (fetched) writeKeepingInvalidated<T>(detailQueryOptions(fetched.id).queryKey, () => fetched);
    entity = fetched;
  }

  if (!entity) {
    if (onlineManager.isOnline()) throw notFound();
    toastOffline('c:offline.open_page');
    throw redirect({ to: '/home', replace: true });
  }

  // `to: '.'` resolves against the pending location: a layout's redirect keeps the path below the layout.
  if (params[slugParam] !== entity.slug) {
    throw redirect({ to: '.', params: { ...params, [slugParam]: entity.slug }, search: true, hash: true, replace: true });
  }

  return entity;
}

/** @public What the `beforeLoad` of a channel's layout route below the organization's receives. */
export interface ChannelLayoutArgs {
  params: { organizationSlug: string; slug: string };
  context: { organizationId: string };
  cause: RouteCause;
}

interface NestedChannelQueries<T extends ResolvedChannel, TQueryKey extends QueryKey> {
  detailQueryOptions: (id: string, organizationId: string) => QueryExecuteOptions<T, DefaultError, T, T, TQueryKey>;
  fetchBySlug: (slug: string, organizationId: string) => Promise<T | undefined>;
}

/** @public {@link resolveChannelBySlug} for a channel below the organization: by id, or by slug within its organization. */
export function resolveNestedChannel<T extends ResolvedChannel & { organizationId: string }, TQueryKey extends QueryKey>(
  entityType: ChannelEntityType,
  { params, context, cause }: ChannelLayoutArgs,
  { detailQueryOptions, fetchBySlug }: NestedChannelQueries<T, TQueryKey>,
): Promise<T> {
  const { organizationId } = context;

  return resolveChannelBySlug({
    params,
    slugParam: 'slug',
    findInCache: (idOrSlug) =>
      findInCache<T>(entityType, (channel) => channel.id === idOrSlug || (channel.slug === idOrSlug && channel.organizationId === organizationId)),
    detailQueryOptions: (id) => detailQueryOptions(id, organizationId),
    fetchBySlug: (slug) => fetchBySlug(slug, organizationId),
    cause,
  });
}
