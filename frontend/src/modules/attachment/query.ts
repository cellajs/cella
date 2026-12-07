import type { QueryClient, UseMutationOptions } from '@tanstack/react-query';
import { infiniteQueryOptions, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import { useSyncExternalStore } from 'react';
import {
  type Attachment,
  getAttachment,
  type ListAttachmentsData,
  listAttachments,
  type OpenAttachmentShareResponse,
  openAttachmentShare,
  presignAttachmentShareUrls,
} from 'sdk';
import { zAttachment } from 'sdk/zod.gen';
import { appConfig, hierarchy } from 'shared';
import type { ApiError } from '~/lib/api';
import type { VisitorViewProps } from '~/lib/entity-modules';
import { clearStoredUploads, hasPendingUploads, isPendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import type {
  CreateAttachmentInput,
  CreateAttachmentVars,
  DeleteAttachmentVars,
  ShareAttachmentVars,
  UpdateAttachmentFullVars,
  UpdateAttachmentVars,
} from '~/modules/attachment/query-mutations';
import {
  attachmentCreateKeys,
  batchUpdateAttachmentsMutationFn,
  createAttachmentsMutationFn,
  deleteAttachmentsMutationFn,
  shareAttachmentMutationFn,
  unshareAttachmentMutationFn,
  updateAttachmentMutationFn,
} from '~/modules/attachment/query-mutations';
import { attachmentsSearchDefaults } from '~/modules/attachment/search-params-schemas';
import { toaster } from '~/modules/common/toaster/toaster';
import { isPassedEndRefusal, shareMarkKeys } from '~/modules/share/share-status';
import { useVisitorQueryOptions } from '~/modules/share/visitor-reads';
import { insertEntitiesIntoHome } from '~/query/basic/apply-entity-to-lists';
import { cacheRemove, cacheUpdate, cancelKeepingMark, removeDetailQueriesById, writeKeepingMark } from '~/query/basic/cache-mutations';
import { createOptimisticEntity } from '~/query/basic/create-optimistic';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { registerEntityQueryKeys, syncChunkSize } from '~/query/basic/entity-query-registry';
import { fetchAllPages } from '~/query/basic/fetch-all-pages';
import { createCacheFinder, findCachedEntry } from '~/query/basic/find-in-list-cache';
import { liveItems, pageQuery, tokenPaging } from '~/query/basic/infinite-query-options';
import { invalidateIfLastMutation, removePendingMutations } from '~/query/basic/invalidation-helpers';
import { resolveQueryOrgTenantIds } from '~/query/basic/org-tenant-ids';
import { syncStaleTime } from '~/query/basic/sync-stale-state';
import { syncedListOptions } from '~/query/basic/synced-list-options';
import type { OrgRoutableItemData } from '~/query/basic/types';
import { sendQueuedUpdates } from '~/query/offline/batched-update';
import { registerVariablesVersion } from '~/query/offline/mutation-variables';
import { prepareProductDelete } from '~/query/offline/prepare-delete';
import { buildPreparedHandlers, type PreparedVars } from '~/query/offline/prepared-mutation';
import { squashIntoPendingCreate, squashPendingMutation } from '~/query/offline/squash-utils';
import { createStxForCreate, createStxForDelete, createStxForUpdate } from '~/query/offline/stx-utils';
import { mergeServerResponse, writeEntityToCache } from '~/query/offline/update-success-utils';
import { queryClient } from '~/query/query-client';
import type { ListFilters } from '~/query/types';
import { createResourceError } from '~/utils/resource-error';

type AttachmentFilters = ListFilters<NonNullable<ListAttachmentsData['query']>>;

const baseKeys = createEntityKeys<AttachmentFilters>('attachment');
const keys = {
  ...baseKeys,
  list: {
    ...baseKeys.list,
    filtered: (organizationId: string, filters: AttachmentFilters) => ['attachment', 'list', organizationId, filters] as const,
  },
};
// A narrowed range fetch names the channel that covers the due views; org-wide passes none.
registerEntityQueryKeys('attachment', keys, ({ organizationId, tenantId, channelId, query }) =>
  listAttachments({ path: { tenantId, organizationId }, query: { ...query, channelId } }),
);
export const attachmentQueryKeys = keys;

const handleError = createResourceError('attachment');

/** Marks the organization's lists for a refetch; the active ones refetch now unless another attachment mutation is pending. */
const invalidateOrgLists = (queryClient: QueryClient, organizationId: string) =>
  invalidateIfLastMutation(queryClient, keys.all, keys.list.org(organizationId));

/** Writes an edit into the cached row of the org lists and the detail. */
const patchCachedAttachment = (queryClient: QueryClient, organizationId: string, row: Attachment, ops: Partial<Attachment>) => {
  const patched = { ...row, ...ops, updatedAt: new Date().toISOString() };
  cacheUpdate(keys.list.org(organizationId), [patched]);
  writeKeepingMark(queryClient, keys.detail.byId(row.id), () => patched);
};

/** Writes the row a write answered into the org lists and the detail, over the cached row: the write's own echo fetches nothing. */
const writeAnsweredAttachment = (queryClient: QueryClient, organizationId: string, answered: Attachment, mutatedKeys: string[]) => {
  const merged = mergeServerResponse({ queryClient, cached: findAttachmentInCache(answered.id), serverEntity: answered, mutatedKeys });
  writeEntityToCache({ entity: merged, listKey: keys.list.org(organizationId), detailKey: keys.detail.byId(answered.id), queryClient });
};

type AttachmentsListParams = AttachmentFilters & { tenantId: string; organizationId: string; limit?: number };

export const attachmentsListQueryOptions = (params: AttachmentsListParams) => {
  const {
    tenantId,
    organizationId,
    q = attachmentsSearchDefaults.q,
    orderBy = attachmentsSearchDefaults.orderBy,
    limit = appConfig.pageSizes.attachments,
  } = params;

  const filters = { q, orderBy };

  const paging = tokenPaging((pageToken, signal) =>
    listAttachments({ path: { tenantId, organizationId }, query: { ...filters, ...pageQuery(limit, pageToken) }, signal }).then(liveItems),
  );
  return syncedListOptions(
    infiniteQueryOptions({
      queryKey: keys.list.filtered(organizationId, filters),
      ...paging,
      meta: { ...paging.meta, persist: false },
      staleTime: syncStaleTime,
    }),
  );
};

/**
 * Where attachments live below the organization, a row enters its channel's home list, so the org-wide list spans homes:
 * it takes a filtered key, which live sync invalidates and refetches (`create-query-keys.ts`).
 */
const orgListSpansHomes = hierarchy.possibleHomeChannels('attachment').some((type) => type !== 'organization');

export const attachmentsCanonicalOptions = ({ organizationId, tenantId }: { organizationId: string; tenantId: string }) =>
  syncedListOptions(
    queryOptions({
      queryKey: orgListSpansHomes ? keys.list.filtered(organizationId, { channelId: organizationId }) : keys.list.home(organizationId),
      queryFn: async () =>
        fetchAllPages((page) => listAttachments({ path: { tenantId, organizationId }, query: page }).then(liveItems), syncChunkSize),
      staleTime: syncStaleTime,
    }),
    { organizationId, tenantId },
  );

export const attachmentQueryOptions = (tenantId: string, organizationId: string, id: string) =>
  queryOptions({
    queryKey: keys.detail.byId(id),
    queryFn: ({ signal }) => getAttachment({ path: { tenantId, organizationId, attachmentId: id }, signal }),
    initialData: () => findAttachmentInCache(id),
    initialDataUpdatedAt: () => findCachedEntry<Attachment>('attachment', id)?.updatedAt,
    staleTime: syncStaleTime,
  });

export const findAttachmentInCache = createCacheFinder<Attachment>('attachment');

const subscribeToAttachments = (onChange: () => void) =>
  queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] === 'attachment') onChange();
  });

/** The stored key of a cached attachment's file variant, current as its row reaches or changes in the cache. */
export const useCachedAttachmentKey = (attachmentId: string | undefined, variant: keyof Attachment['keys']) =>
  useSyncExternalStore(subscribeToAttachments, () => (attachmentId ? (findAttachmentInCache(attachmentId)?.keys[variant] ?? null) : null));

/** A cached attachment, current as it changes in the cache; undefined while none is cached. */
export const useCachedAttachment = (attachmentId: string) => useSyncExternalStore(subscribeToAttachments, () => findAttachmentInCache(attachmentId));

/** An attachment by id from the cache, else from the permission-checked endpoint; null when it is gone or denied. */
export const fetchAttachment = (tenantId: string, organizationId: string, id: string) =>
  queryClient
    .query({
      ...attachmentQueryOptions(tenantId, organizationId, id),
      staleTime: 'static',
      meta: { suppressGlobalErrorToast: ({ status }) => status === 403 || status === 404 },
    })
    .catch(() => null);

export const useGroupAttachments = (tenantId: string | undefined, organizationId: string | undefined, groupId: string | undefined) => {
  const { data } = useQuery({
    ...attachmentsCanonicalOptions({ organizationId: organizationId!, tenantId: tenantId! }),
    enabled: !!tenantId && !!organizationId && !!groupId,
    select: ({ results }) => {
      if (!groupId) return null;
      const filtered = results.filter((item) => item.groupId === groupId);
      return filtered.length > 0 ? filtered : null;
    },
  });

  return data ?? null;
};

type CreateData = Awaited<ReturnType<typeof createAttachmentsMutationFn>>;
type ShareData = Awaited<ReturnType<typeof shareAttachmentMutationFn>>;
type UpdateData = Awaited<ReturnType<typeof updateAttachmentMutationFn>>;
type DeleteData = Awaited<ReturnType<typeof deleteAttachmentsMutationFn>>;

/** Shared by the live hook and the offline-replay defaults: callbacks take the QueryClient and derive the org key from durable variables, since onMutate does not re-run on replay. */
export const attachmentCreateOptions = (
  queryClient: QueryClient,
): UseMutationOptions<CreateData, ApiError, CreateAttachmentVars, { optimisticAttachments: OrgRoutableItemData[] }> => ({
  mutationKey: keys.create,
  scope: { id: 'attachment' },
  mutationFn: createAttachmentsMutationFn,
  meta: { suppressGlobalErrorToast: true },
  onMutate: async ({ tenantId, organizationId, data }) => {
    const orgKey = keys.list.org(organizationId);
    await cancelKeepingMark(queryClient, orgKey);
    const optimisticAttachments = data.map((attachment) => createOptimisticEntity(zAttachment, { ...attachment, tenantId, organizationId }));
    insertEntitiesIntoHome(queryClient, optimisticAttachments);
    return { optimisticAttachments };
  },
  onError: (error, variables, context) => {
    handleError('create', error);
    if (context?.optimisticAttachments) cacheRemove(keys.list.org(variables.organizationId), context.optimisticAttachments);
  },
  onSuccess: (result, variables, context) => {
    const orgKey = keys.list.org(variables.organizationId);
    if (context?.optimisticAttachments) cacheRemove(orgKey, context.optimisticAttachments);
    insertEntitiesIntoHome(queryClient, result.results);
    // The own-create echo only patches rows already cached, so a list that spans homes refetches here.
    if (orgListSpansHomes) queryClient.invalidateQueries({ queryKey: attachmentsCanonicalOptions(variables).queryKey });
  },
  onSettled: (_data, error, variables) => {
    if (error) invalidateOrgLists(queryClient, variables.organizationId);
  },
});

const attachmentUpdateOptions = (
  queryClient: QueryClient,
): UseMutationOptions<UpdateData, ApiError, UpdateAttachmentFullVars, { previousAttachment: Attachment | undefined }> => ({
  mutationKey: keys.update,
  scope: { id: 'attachment' },
  mutationFn: (variables, context) =>
    sendQueuedUpdates(variables, context, {
      single: updateAttachmentMutationFn,
      many: batchUpdateAttachmentsMutationFn,
      batchable: (ops) => !('description' in ops),
    }),
  meta: { suppressGlobalErrorToast: true },
  onMutate: async ({ organizationId, id, ops }) => {
    await cancelKeepingMark(queryClient, keys.list.org(organizationId));
    await cancelKeepingMark(queryClient, keys.detail.byId(id));

    const previousAttachment = findAttachmentInCache(id);
    if (previousAttachment) patchCachedAttachment(queryClient, organizationId, previousAttachment, ops);
    return { previousAttachment };
  },
  onError: (error, variables, context) => {
    // Deleted while the update was under way: nothing to report, and a rollback would put the row back in the cache.
    if (context?.previousAttachment && !findAttachmentInCache(context.previousAttachment.id)) return;
    handleError('update', error);
    if (context?.previousAttachment) {
      cacheUpdate(keys.list.org(variables.organizationId), [context.previousAttachment]);
      writeKeepingMark(queryClient, keys.detail.byId(context.previousAttachment.id), () => context.previousAttachment);
    }
  },
  onSuccess: (updatedAttachment, { organizationId, ops }) =>
    writeAnsweredAttachment(queryClient, organizationId, updatedAttachment, ops ? Object.keys(ops) : []),
  onSettled: (_data, error, variables) => {
    if (error) invalidateOrgLists(queryClient, variables.organizationId);
  },
});

export const attachmentDeleteOptions = (
  queryClient: QueryClient,
): UseMutationOptions<DeleteData, ApiError, DeleteAttachmentVars, { deletedAttachments: Attachment[] }> => ({
  mutationKey: keys.delete,
  scope: { id: 'attachment' },
  mutationFn: deleteAttachmentsMutationFn,
  meta: { suppressGlobalErrorToast: true },
  onMutate: async ({ organizationId, rows }) => {
    const orgKey = keys.list.org(organizationId);
    const attachmentIds = rows.map((row) => row.id);
    removePendingMutations(queryClient, keys.update, attachmentIds);
    await cancelKeepingMark(queryClient, orgKey);
    cacheRemove(orgKey, rows);
    removeDetailQueriesById(queryClient, keys.detail.base, attachmentIds);
    return { deletedAttachments: rows };
  },
  onError: (error, _variables, context) => {
    handleError('delete', error);
    if (context?.deletedAttachments) insertEntitiesIntoHome(queryClient, context.deletedAttachments);
  },
  onSuccess: (result, variables) => {
    const rejectedIds = result?.rejectedIds ?? [];
    const rejectedSet = new Set(rejectedIds);
    // A replayed create or a list read may have put a row back while the delete waited, and its own echo fetches nothing.
    const deleted = variables.rows.filter((row) => !rejectedSet.has(row.id));
    cacheRemove(keys.list.org(variables.organizationId), deleted);
    removeDetailQueriesById(
      queryClient,
      keys.detail.base,
      deleted.map(({ id }) => id),
    );
    if (rejectedIds.length === 0) return;
    const rejectedAttachments = variables.rows.filter((row) => rejectedSet.has(row.id));
    insertEntitiesIntoHome(queryClient, rejectedAttachments);
    toaster.info(i18n.t('c:resources_delete_denied', { count: rejectedIds.length, total: variables.rows.length }));
  },
  onSettled: (data, error, variables) => {
    // A row put back is as the delete held it: remote changes were kept from the cache while it was pending.
    if (error || data?.rejectedIds?.length) invalidateOrgLists(queryClient, variables.organizationId);
  },
});

export const useAttachmentCreateMutation = (tenantId: string, organizationId: string) => {
  const queryClient = useQueryClient();
  const mutation = useMutation(attachmentCreateOptions(queryClient));

  const prepare = (data: CreateAttachmentInput): PreparedVars<CreateAttachmentVars> => ({
    kind: 'run',
    vars: { tenantId, organizationId, data, stx: createStxForCreate() },
  });

  return { ...mutation, ...buildPreparedHandlers(mutation, prepare) };
};

export const useAttachmentUpdateMutation = (tenantId: string, organizationId: string) => {
  const queryClient = useQueryClient();
  const mutation = useMutation(attachmentUpdateOptions(queryClient));

  const prepare = ({ id, ops }: UpdateAttachmentVars): PreparedVars<UpdateAttachmentFullVars> => {
    if (squashIntoPendingCreate(queryClient, keys.create, id, ops, attachmentCreateKeys)) {
      const cached = findAttachmentInCache(id);
      if (cached) patchCachedAttachment(queryClient, organizationId, cached, ops);
      return { kind: 'coalesced' };
    }

    const newStx = createStxForUpdate(Object.keys(ops));
    const { ops: mergedOps, stx } = squashPendingMutation(queryClient, keys.update, id, ops, newStx);
    return { kind: 'run', vars: { tenantId, organizationId, id, ops: mergedOps, stx } };
  };

  return { ...mutation, ...buildPreparedHandlers(mutation, prepare) };
};

/**
 * `~share` and `~unshare` need the server: they never pause, queue or replay, and take no mutation defaults.
 * `gcTime: 0` drops a share from the mutation cache, its link with it, once its control unmounts. A refused end shows
 * in the control as an ended share.
 */
const shareMutationOptions = {
  networkMode: 'always',
  retry: false,
  gcTime: 0,
  meta: { suppressGlobalErrorToast: isPassedEndRefusal },
} as const;

/** Shares an attachment; the answer's link is the caller's to keep. */
export const useAttachmentShareMutation = () => {
  const queryClient = useQueryClient();
  return useMutation<ShareData, ApiError, ShareAttachmentVars>({
    ...shareMutationOptions,
    mutationFn: shareAttachmentMutationFn,
    onSuccess: ({ attachment }, { organizationId }) => writeAnsweredAttachment(queryClient, organizationId, attachment, shareMarkKeys),
  });
};

export const useAttachmentUnshareMutation = () => {
  const queryClient = useQueryClient();
  return useMutation<Attachment, ApiError, ShareAttachmentVars>({
    ...shareMutationOptions,
    mutationFn: unshareAttachmentMutationFn,
    onSuccess: (attachment, { organizationId }) => writeAnsweredAttachment(queryClient, organizationId, attachment, shareMarkKeys),
  });
};

/** A visitor's read of the file a share code opens, through the share's own route alone. */
export const useSharedAttachment = ({ tenantId, shareCode }: VisitorViewProps) =>
  useQuery({
    ...useVisitorQueryOptions('attachment'),
    queryFn: ({ signal }) => openAttachmentShare({ path: { tenantId }, body: { shareCode }, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Signs again before a URL signed under a share expires, which it does after 15 minutes at most: the newest waits for a download and for a renderer whose URL fails. */
const shareResignMs = 10 * 60 * 1000;

/** URLs of a shared file's variants, signed by the share's own route alone, again while the page is visible and on its return to view. */
export const useSharedAttachmentUrls = (
  { tenantId, shareCode }: VisitorViewProps,
  attachmentId: string,
  variants: OpenAttachmentShareResponse['variants'],
) =>
  useQuery({
    ...useVisitorQueryOptions('attachment-urls'),
    queryFn: ({ signal }) =>
      presignAttachmentShareUrls({
        path: { tenantId },
        body: { shareCode, items: variants.map((variant) => ({ attachmentId, variant })) },
        signal,
      }),
    staleTime: shareResignMs,
    refetchInterval: shareResignMs,
    refetchOnWindowFocus: true,
  });

/** A row whose create never left the device leaves the cache without a request (`prepareProductDelete`). */
export const prepareAttachmentDelete = (
  queryClient: QueryClient,
  { tenantId, organizationId }: { tenantId: string; organizationId: string },
  attachments: Attachment[],
): PreparedVars<DeleteAttachmentVars> =>
  prepareProductDelete(queryClient, keys, keys.list.org(organizationId), attachments, (rows) => ({
    tenantId,
    organizationId,
    rows,
    stx: createStxForDelete(),
  }));

export const useAttachmentDeleteMutation = (tenantId: string, organizationId: string) => {
  const queryClient = useQueryClient();
  const mutation = useMutation(attachmentDeleteOptions(queryClient));
  const prepare = (attachments: Attachment[]) => prepareAttachmentDelete(queryClient, { tenantId, organizationId }, attachments);
  return { ...mutation, ...buildPreparedHandlers(mutation, prepare) };
};

// Mutation defaults (offline persistence): set when the module loads, before the cache restore hydrates a queued mutation.
queryClient.setQueryDefaults(keys.detail.base, {
  queryFn: ({ queryKey }) => {
    const id = queryKey[2] as string;
    const cached = findAttachmentInCache(id);
    const { organizationId, tenantId } = resolveQueryOrgTenantIds(cached, 'attachment');
    return getAttachment({ path: { attachmentId: id, organizationId, tenantId } });
  },
});

queryClient.setMutationDefaults(keys.create, attachmentCreateOptions(queryClient));
queryClient.setMutationDefaults(keys.update, attachmentUpdateOptions(queryClient));
queryClient.setMutationDefaults(keys.delete, attachmentDeleteOptions(queryClient));

// Version 2 of a create sends each row's `size` as a byte count; a bundle of version 1 queued it as a string.
registerVariablesVersion(keys.create, 2, (variables) => {
  if (typeof variables !== 'object' || variables === null || !('data' in variables) || !Array.isArray(variables.data)) return null;
  const data = variables.data.map((row: unknown) =>
    typeof row === 'object' && row !== null && 'size' in row && typeof row.size === 'string' ? { ...row, size: Number(row.size) } : row,
  );
  return { ...variables, data };
});

// A placeholder turns into its file once a row with stored keys reaches the cache: from sync, a create or a key link.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.query.queryKey[0] !== 'attachment' || !hasPendingUploads()) return;
  clearStoredUploads((id) => {
    const row = findAttachmentInCache(id);
    return !!row && !isPendingUpload(row);
  });
});
