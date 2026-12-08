import { type DefaultError, onlineManager, type QueryExecuteOptions, type QueryKey } from '@tanstack/react-query';
import { redirect } from '@tanstack/react-router';
import i18n from 'i18next';
import { isUuid } from 'shared/utils/entity-id';
import { toaster } from '~/modules/common/toaster/toaster';
import { writeKeepingMark } from '~/query/basic/cache-mutations';
import { queryClient } from '~/query/query-client';
import { rewriteUrlToSlug } from '~/utils/rewrite-url-to-slug';

type ResolveChannelBySlugConfig<T extends { id: string; slug: string }, TParams extends Record<string, string>, TQueryKey extends QueryKey> = {
  idOrSlug: string;
  tenantId: string;
  /** Finds the entity in a list cache. */
  findInCache: (idOrSlug: string, tenantId: string) => T | undefined;
  detailQueryOptions: (id: string) => QueryExecuteOptions<T, DefaultError, T, T, TQueryKey>;
  /** Called only when no list cache holds the entity and the param is not an id. */
  fetchBySlug: () => Promise<T>;
  /** Default true: offline, takes the cached detail without running its query. */
  readRequiresOnline?: boolean;
  /** Refetches a stale cached entry in the background; an entry this call seeded refetches even when false. */
  revalidateIfStale?: boolean;
  params: TParams;
  buildSlugOverrides: (entity: T) => Partial<Record<keyof TParams, string>>;
};

/** Rewrites the URL to the resolved channel's slug, and redirects to /home when the param resolves to nothing. */
export async function resolveChannelBySlug<
  T extends { id: string; slug: string },
  TParams extends Record<string, string>,
  TQueryKey extends QueryKey,
>(config: ResolveChannelBySlugConfig<T, TParams, TQueryKey>): Promise<T> {
  const {
    idOrSlug,
    tenantId,
    findInCache,
    detailQueryOptions,
    fetchBySlug,
    readRequiresOnline = true,
    revalidateIfStale,
    params,
    buildSlugOverrides,
  } = config;

  const isOnline = onlineManager.isOnline();

  const cached = findInCache(idOrSlug, tenantId);

  let entity: T | undefined;

  if (cached) {
    const options = detailQueryOptions(cached.id);

    // Seeds the detail for an instant read, stamped never fetched: a list row lacks the detail's counts.
    const seeded = !queryClient.getQueryData<T>(options.queryKey);
    if (seeded) writeKeepingMark<T>(queryClient, options.queryKey, () => cached, { updatedAt: 0 });

    // The plain `query(options)` refetch runs online only: offline, it would leave the detail query in an error state.
    if (readRequiresOnline && !isOnline) {
      entity = queryClient.getQueryData<T>(options.queryKey);
    } else {
      const read = await queryClient.query({ ...options, staleTime: 'static' });
      // The list row and the cached detail can name two slugs after a rename: the server's row decides.
      const slugsDisagree = isOnline && read.slug !== cached.slug;
      entity = slugsDisagree ? await queryClient.query({ ...options, staleTime: 0 }) : read;
      if (!slugsDisagree && (revalidateIfStale || seeded) && isOnline) void queryClient.query(options).catch(() => {});
    }
  } else if (isOnline && isUuid(idOrSlug)) {
    // A link by id may name a channel no list holds yet
    entity = await queryClient.query(detailQueryOptions(idOrSlug));
  } else if (isOnline) {
    // Runs through the query cache for its error handling, and leaves no slug-keyed entry behind.
    const fetched = await queryClient.query({ queryKey: ['slug-fetch', crypto.randomUUID()], queryFn: fetchBySlug, gcTime: 0 });
    writeKeepingMark<T>(queryClient, detailQueryOptions(fetched.id).queryKey, () => fetched);
    entity = fetched;
  }

  if (entity == null) {
    if (!onlineManager.isOnline()) toaster.warning(i18n.t('c:offline_cache_miss.text'));
    throw redirect({ to: '/home', replace: true });
  }

  rewriteUrlToSlug(params, buildSlugOverrides(entity));

  return entity;
}
