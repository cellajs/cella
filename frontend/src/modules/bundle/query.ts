import type { QueryClient, UseMutationOptions } from '@tanstack/react-query';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  type Bundle,
  batchDeleteBundles,
  type CreateBundleData,
  createBundle,
  downloadBundle,
  listBundles,
  refreshBundle,
  type StartBundleVolumeData,
  startBundleVolume,
} from 'sdk';
import { zBundle } from 'sdk/zod.gen';
import type { ApiError } from '~/lib/api';
import { toaster } from '~/modules/common/toaster/toaster';
import { canAccess, userAccess } from '~/modules/entities/use-can';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { userStore } from '~/modules/user/user-store';
import { insertEntitiesIntoHome } from '~/query/basic/apply-entity-to-lists';
import { cacheRemove, cancelKeepingMark, removeDetailQueriesById } from '~/query/basic/cache-mutations';
import { createOptimisticEntity } from '~/query/basic/create-optimistic';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { registerEntityQueryKeys, syncChunkSize } from '~/query/basic/entity-query-registry';
import { fetchAllPages } from '~/query/basic/fetch-all-pages';
import { createCacheFinder } from '~/query/basic/find-in-list-cache';
import { liveItems } from '~/query/basic/infinite-query-options';
import { invalidateIfLastMutation, removePendingMutations } from '~/query/basic/invalidation-helpers';
import { syncStaleTime } from '~/query/basic/sync-stale-state';
import { syncedListOptions } from '~/query/basic/synced-list-options';
import type { DeleteVariables } from '~/query/offline/mutation-variables';
import { prepareProductDelete } from '~/query/offline/prepare-delete';
import { buildPreparedHandlers, type PreparedVars } from '~/query/offline/prepared-mutation';
import { createStxForDelete } from '~/query/offline/stx-utils';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { createResourceError } from '~/utils/resource-error';

const keys = createEntityKeys<Record<string, never>>('bundle');
registerEntityQueryKeys('bundle', keys, ({ organizationId, tenantId, query, rangeKey }) =>
  listBundles({ path: { tenantId, organizationId }, query, headers: { 'x-range-key': rangeKey } }),
);
export const bundleQueryKeys = keys;

const handleError = createResourceError('bundle');

/** `quiet`: a delete an export sends for a bundle of its own it gave up, which reports nothing and takes a bundle gone already for deleted. */
type DeleteBundleVars = DeleteVariables<Bundle> & { quiet?: boolean };

type BundlePath = QueryOrgContext & { bundleId: string };

/** Every bundle of the organization the caller reads, which sync keeps fresh: their own, or every one for a system admin. */
export const bundlesCanonicalOptions = ({ organizationId, tenantId }: QueryOrgContext) =>
  syncedListOptions(
    queryOptions({
      queryKey: keys.list.home(organizationId),
      queryFn: async () => fetchAllPages((page) => listBundles({ path: { tenantId, organizationId }, query: page }).then(liveItems), syncChunkSize),
      staleTime: syncStaleTime,
    }),
    { organizationId, tenantId },
  );

export const findBundleInCache = createCacheFinder<Bundle>('bundle');

/** Whether the signed-in user may create a bundle in the organization, by the memberships the cache holds; false until they load. */
export function mayCreateBundleIn(organizationId: string): boolean {
  const memberships = queryClient.getQueryData(myMembershipsQueryOptions().queryKey)?.results;
  const { user, isSystemAdmin } = userStore.getState();
  if (!user || !memberships) return false;
  return canAccess(userAccess(user, isSystemAdmin, memberships), 'create', 'bundle', { id: organizationId, entityType: 'organization' });
}

const writeBundleToCache = (bundle: Bundle) => insertEntitiesIntoHome(queryClient, [bundle]);

/** Creates a bundle for the export that goes on to start its volumes, and writes it into the cache: no replay could start them. */
export async function createBundleOf(context: QueryOrgContext, body: CreateBundleData['body']) {
  const bundle = await createBundle({ path: context, body });
  writeBundleToCache(bundle);
  return bundle;
}

/** Starts one volume of a bundle and writes the row it answers with into the cache; the answer names where its text entries go. */
export async function startBundleVolumeOf(path: BundlePath, body: StartBundleVolumeData['body'], signal?: AbortSignal) {
  const target = await startBundleVolume({ path, body, signal });
  writeBundleToCache(target.bundle);
  return target;
}

const refreshDelaysMs = [15_000, 30_000, 60_000, 120_000];

/**
 * Asks the server how a building bundle stands, after each delay of `refreshDelaysMs` while the tab is visible, the last
 * one repeating, and writes its answer into the cache. One query per bundle, whoever observes it: the card and the dialog
 * over it refresh a bundle once. Its key lies outside the entity keys and `static` keeps it out of any invalidation.
 */
export const bundleRefreshOptions = ({ id, tenantId, organizationId }: Pick<Bundle, 'id' | 'tenantId' | 'organizationId'>) =>
  queryOptions({
    queryKey: ['bundle-refresh', id],
    queryFn: async () => {
      // A refusal, such as the hourly cap, waits for the next turn like any answer
      await refreshBundle({ path: { tenantId, organizationId, bundleId: id } }).then(writeBundleToCache, () => undefined);
      return null;
    },
    initialData: null,
    staleTime: 'static',
    refetchInterval: (query) => refreshDelaysMs[Math.min(query.state.dataUpdateCount, refreshDelaysMs.length - 1)],
    // Gone once nothing shows the bundle: a bundle seen building again starts at the first delay
    gcTime: 0,
    meta: { persist: false },
  });

/** A signed link to one volume's zip, valid for a few minutes. */
export const bundleDownloadLink = async (path: BundlePath, volume: number) => (await downloadBundle({ path, body: { volume } })).url;

const deleteBundlesMutationFn = ({ tenantId, organizationId, rows, stx }: DeleteBundleVars) =>
  batchDeleteBundles({ path: { tenantId, organizationId }, body: { ids: rows.map((row) => row.id), stx } });

type DeleteData = Awaited<ReturnType<typeof deleteBundlesMutationFn>>;

const bundleDeleteOptions = (queryClient: QueryClient): UseMutationOptions<DeleteData, ApiError, DeleteBundleVars, { deleted: Bundle[] }> => ({
  mutationKey: keys.delete,
  scope: { id: 'bundle' },
  mutationFn: deleteBundlesMutationFn,
  meta: { suppressGlobalErrorToast: true },
  onMutate: async ({ organizationId, rows }) => {
    const orgKey = keys.list.org(organizationId);
    const ids = rows.map((row) => row.id);
    removePendingMutations(queryClient, keys.update, ids);
    await cancelKeepingMark(queryClient, orgKey);
    cacheRemove(orgKey, rows);
    removeDetailQueriesById(queryClient, keys.detail.base, ids);
    return { deleted: rows };
  },
  onError: (error, variables, context) => {
    if (variables.quiet) return;
    handleError('delete', error);
    if (context?.deleted) insertEntitiesIntoHome(queryClient, context.deleted);
  },
  onSuccess: (result, variables) => {
    const rejected = new Set(variables.quiet ? [] : (result?.rejectedIds ?? []));
    const deleted = variables.rows.filter((row) => !rejected.has(row.id));
    cacheRemove(keys.list.org(variables.organizationId), deleted);
    removeDetailQueriesById(
      queryClient,
      keys.detail.base,
      deleted.map(({ id }) => id),
    );
    if (rejected.size === 0) return;
    insertEntitiesIntoHome(
      queryClient,
      variables.rows.filter((row) => rejected.has(row.id)),
    );
    toaster.info(i18n.t('c:resources_delete_denied', { count: rejected.size, total: variables.rows.length }));
  },
  onSettled: (data, error, variables) => {
    if (error || data?.rejectedIds?.length) invalidateIfLastMutation(queryClient, keys.all, keys.list.org(variables.organizationId));
  },
});

const prepareDelete = ({ tenantId, organizationId }: QueryOrgContext, bundles: Bundle[], quiet?: boolean): PreparedVars<DeleteBundleVars> =>
  prepareProductDelete(queryClient, keys, keys.list.org(organizationId), bundles, (rows) => ({
    tenantId,
    organizationId,
    rows,
    stx: createStxForDelete(),
    ...(quiet && { quiet }),
  }));

export const useBundleDeleteMutation = (context: QueryOrgContext) => {
  const queryClient = useQueryClient();
  const mutation = useMutation(bundleDeleteOptions(queryClient));
  return { ...mutation, ...buildPreparedHandlers(mutation, (bundles: Bundle[]) => prepareDelete(context, bundles)) };
};

/** Deletes a bundle an export made and gave up, by id, through the queued delete: offline it waits for its replay. */
export function discardBundle(context: QueryOrgContext, bundleId: string): Promise<void> {
  // A create whose answer was lost left no row in the cache: the delete needs its id alone
  const row = findBundleInCache(bundleId) ?? createOptimisticEntity(zBundle, { id: bundleId, ...context });
  const prepared = prepareDelete(context, [row], true);
  if (prepared.kind !== 'run') return Promise.resolve();
  return queryClient
    .getMutationCache()
    .build(queryClient, { mutationKey: keys.delete })
    .execute(prepared.vars)
    .then(() => undefined);
}

queryClient.setMutationDefaults(keys.delete, bundleDeleteOptions(queryClient));
