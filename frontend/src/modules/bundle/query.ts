// review status:unreviewed

import { queryOptions, useMutation } from '@tanstack/react-query';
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
import { canAccess, userAccess } from '~/modules/entities/use-can';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { userStore } from '~/modules/user/user-store';
import { createProductKeys } from '~/query/lists/create-query-keys';
import { registerEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { fetchAllPages } from '~/query/lists/fetch-all-pages';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { liveRows } from '~/query/lists/infinite-query-options';
import { syncedListOptions } from '~/query/lists/synced-list-options';
import { writeRows } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';
import { createOptimisticRow } from '~/query/writes/create-optimistic';
import type { DeleteVariables } from '~/query/writes/mutation-variables';
import { withVariablesFrom } from '~/query/writes/prepared-mutation';
import { productDeleteOptions, productDeleteVariables, removeDeletedRows } from '~/query/writes/product-delete';

const keys = createProductKeys<Record<string, never>>('bundle');
registerEntityQueryKeys(keys, ({ organizationId, tenantId, query }) => listBundles({ path: { tenantId, organizationId }, query }));
export const bundleQueryKeys = keys;

/** Outside `keys.delete`: a key under it would also take the delete's defaults. */
const discardKey = ['bundle', 'discard'] as const;

type BundlePath = QueryOrgContext & { bundleId: string };

/** The organization's bundles the caller created and can read. */
export const bundlesCanonicalOptions = ({ organizationId, tenantId }: QueryOrgContext) =>
  syncedListOptions(
    queryOptions({
      queryKey: keys.list.home(organizationId),
      queryFn: async () => fetchAllPages((page) => listBundles({ path: { tenantId, organizationId }, query: page }).then(liveRows)),
    }),
    { organizationId, tenantId },
  );

/** Decides from the cached memberships; false until they load. */
export function mayCreateBundleIn(organizationId: string): boolean {
  const memberships = queryClient.getQueryData(myMembershipsQueryOptions().queryKey)?.results;
  const { user } = userStore.getState();
  if (!user || !memberships) return false;
  return canAccess(userAccess(user, memberships), 'create', 'bundle', { id: organizationId, entityType: 'organization' });
}

const writeBundleToCache = (bundle: Bundle) => writeRows([bundle]);

/** Not a queued mutation: a replay could not start the bundle's volumes. */
export async function createBundleOf(context: QueryOrgContext, body: CreateBundleData['body']) {
  const bundle = await createBundle({ path: context, body });
  writeBundleToCache(bundle);
  return bundle;
}

export async function startBundleVolumeOf(path: BundlePath, body: StartBundleVolumeData['body'], signal?: AbortSignal) {
  const target = await startBundleVolume({ path, body, signal });
  writeBundleToCache(target.bundle);
  return target;
}

const refreshDelaysMs = [15_000, 30_000, 60_000, 120_000];

/** Polls a building bundle; its key lies outside the entity keys and `static` keeps it out of any invalidation. */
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

const sendDelete = ({ tenantId, organizationId, rows, stx }: DeleteVariables<Bundle>) =>
  batchDeleteBundles({ path: { tenantId, organizationId }, body: { ids: rows.map((row) => row.id), stx } });

const deleteOptions = productDeleteOptions({ keys, send: sendDelete });

const { onError: _reportsAndRestores, onSuccess: _restoresRefused, ...deleteSteps } = deleteOptions;

/**
 * Discards an export the run began: it reports nothing and puts nothing back, and the list read after a refusal shows
 * what the server kept. A bundle gone already counts as deleted.
 */
const discardOptions: typeof deleteOptions = {
  ...deleteSteps,
  mutationKey: discardKey,
  onSuccess: (_answer, { organizationId, rows }) => removeDeletedRows('bundle', organizationId, rows),
};

export const useBundleDeleteMutation = (context: QueryOrgContext) => {
  const mutation = useMutation(deleteOptions);
  return withVariablesFrom(mutation, (bundles: Bundle[]) => productDeleteVariables(context, bundles));
};

/** Deletes through the mutation queue: offline, the delete waits for its replay. */
export function discardBundle(context: QueryOrgContext, bundleId: string): Promise<void> {
  // A create whose answer was lost left no row in the cache: the delete needs its id alone
  const row = findInCache<Bundle>('bundle', bundleId) ?? createOptimisticRow(zBundle, { id: bundleId, ...context });
  const variables = productDeleteVariables(context, [row]);
  if (!variables) return Promise.resolve();
  return queryClient
    .getMutationCache()
    .build(queryClient, { mutationKey: discardKey })
    .execute(variables)
    .then(() => undefined);
}

queryClient.setMutationDefaults(keys.delete, deleteOptions);
queryClient.setMutationDefaults(discardKey, discardOptions);
