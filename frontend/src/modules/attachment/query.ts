// review:unreviewed

import type { QueryCacheNotifyEvent, UseMutationOptions } from '@tanstack/react-query';
import { infiniteQueryOptions, mutationOptions, queryOptions, skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import {
  type Attachment,
  getAttachment,
  type ListAttachmentsData,
  listAttachments,
  type OpenAttachmentShareResponse,
  openAttachmentShare,
  presignAttachmentShareUrls,
  type ResolveLinkCardData,
  type ResolveLinkCardResponse,
  resolveLinkCard,
} from 'sdk';
import { zAttachment } from 'sdk/zod.gen';
import { appConfig, hierarchy } from 'shared';
import type { AttachmentKind } from 'shared/file-kind';
import { parseJson } from 'shared/utils/parse-json';
import { z } from 'zod';
import { ApiError } from '~/lib/api';
import type { VisitorViewProps } from '~/lib/entity-modules';
import { getCloudUrl } from '~/modules/attachment/file-url';
import { clearStoredUploads, hasPendingUploads, isPendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { removeStoredFiles } from '~/modules/attachment/offline/storage-service';
import type {
  CreateAttachmentInput,
  CreateAttachmentVars,
  DeleteAttachmentVars,
  ShareAttachmentVars,
  UpdateAttachmentVars,
} from '~/modules/attachment/query-mutations';
import {
  batchUpdateAttachmentsMutationFn,
  createAttachmentsMutationFn,
  deleteAttachmentsMutationFn,
  shareAttachmentMutationFn,
  unshareAttachmentMutationFn,
  updateAttachmentMutationFn,
} from '~/modules/attachment/query-mutations';
import { attachmentsSearchDefaults } from '~/modules/attachment/search-params-schemas';
import { levelOfDecibels, poolLevels } from '~/modules/common/waveform';
import { shareFieldKeys, shareMutationOptions } from '~/modules/share/share-status';
import { useVisitorQueryOptions } from '~/modules/share/visitor-reads';
import { createProductKeys } from '~/query/lists/create-query-keys';
import { setDetailQueryDefaults } from '~/query/lists/detail-query-defaults';
import { registerEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { fetchAllPages } from '~/query/lists/fetch-all-pages';
import { findInCache, primedDetail } from '~/query/lists/find-in-list-cache';
import { existingRows, tokenPaging } from '~/query/lists/infinite-query-options';
import { syncStaleTime } from '~/query/lists/sync-stale-state';
import { syncedListOptions } from '~/query/lists/synced-list-options';
import type { OrgRow } from '~/query/lists/types';
import { writeRows } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { ListFilters, MutationData, QueryOrgContext } from '~/query/types';
import { createOptimisticRow } from '~/query/writes/create-optimistic';
import { createEntityError } from '~/query/writes/entity-error';
import { invalidateIfLastMutation, syncWriteScope } from '~/query/writes/mutation-queue';
import { registerVariablesVersion } from '~/query/writes/mutation-variables';
import { withVariablesFrom } from '~/query/writes/prepared-mutation';
import { removeCreatedRows, writeCreatedRows } from '~/query/writes/product-create';
import { productDeleteOptions, productDeleteVariables } from '~/query/writes/product-delete';
import { productUpdateOptions, productUpdateVariables, writeAnsweredRow } from '~/query/writes/product-update';
import { createStxForCreate } from '~/query/writes/stx';

type AttachmentFilters = ListFilters<NonNullable<ListAttachmentsData['query']>>;

const keys = createProductKeys<AttachmentFilters>('attachment');
registerEntityQueryKeys(keys, ({ organizationId, tenantId, channelId, query }) =>
  listAttachments({ path: { tenantId, organizationId }, query: { ...query, channelId } }),
);
export const attachmentQueryKeys = keys;

const handleError = createEntityError('attachment');

/** Invalidates the org lists; active ones refetch only when no other attachment mutation is pending. */
const invalidateOrgLists = (organizationId: string) => invalidateIfLastMutation(keys.all, keys.list.org(organizationId));

interface AttachmentsListParams extends Omit<AttachmentFilters, 'kinds' | 'shared'> {
  tenantId: string;
  organizationId: string;
  limit?: number;
  /** None lists every kind. */
  kinds: AttachmentKind[];
  /** True lists the rows whose link opens to anyone now; the table offers no `false`. */
  shared: boolean | undefined;
}

export const attachmentsListQueryOptions = (params: AttachmentsListParams) => {
  const {
    tenantId,
    organizationId,
    q = attachmentsSearchDefaults.q,
    orderBy = attachmentsSearchDefaults.orderBy,
    limit = appConfig.pageSizes.attachments,
    kinds,
    shared,
  } = params;

  // The API reads the kinds comma-separated, and no kinds as an absent param.
  const filters = { q, orderBy, kinds: kinds.join(',') || undefined, shared: shared ? ('true' as const) : undefined };

  const paging = tokenPaging(limit, (page, signal) =>
    listAttachments({ path: { tenantId, organizationId }, query: { ...filters, ...page }, signal }).then(existingRows),
  );
  return syncedListOptions(
    infiniteQueryOptions({
      queryKey: keys.list.filtered(organizationId, filters),
      ...paging,
      meta: { ...paging.meta, persist: false },
    }),
    { staleTime: syncStaleTime },
  );
};

/** When attachments can home below the organization, the org-wide list takes a filtered key that sync refetches. */
const orgListSpansHomes = hierarchy.possibleHomeChannels('attachment').some((type) => type !== 'organization');

const canonicalListKey = (organizationId: string) =>
  orgListSpansHomes ? keys.list.filtered(organizationId, { channelId: organizationId }) : keys.list.home(organizationId);

export const attachmentsCanonicalOptions = ({ organizationId, tenantId }: { organizationId: string; tenantId: string }) =>
  syncedListOptions(
    queryOptions({
      queryKey: canonicalListKey(organizationId),
      queryFn: async () => fetchAllPages((page) => listAttachments({ path: { tenantId, organizationId }, query: page }).then(existingRows)),
    }),
    { organizationId, tenantId },
  );

export const attachmentQueryOptions = (tenantId: string, organizationId: string, id: string) =>
  queryOptions({
    queryKey: keys.detail.byId(id),
    queryFn: ({ signal }) => getAttachment({ path: { tenantId, organizationId, attachmentId: id }, signal }),
    ...primedDetail<Attachment>('attachment', id),
    staleTime: syncStaleTime,
  });

export const findAttachmentInCache = (matcher: string | ((attachment: Attachment) => boolean)) => findInCache<Attachment>('attachment', matcher);

/** A query that enters, leaves or takes new data; observer, fetch and invalidate events change no cached row. */
const changesCachedRows = (event: QueryCacheNotifyEvent) =>
  event.type === 'updated' ? event.action.type === 'success' || event.action.type === 'setState' : event.type === 'added' || event.type === 'removed';

const subscribeToAttachments = (onChange: () => void) =>
  queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] === 'attachment' && changesCachedRows(event)) onChange();
  });

export const useCachedAttachmentKey = (attachmentId: string | undefined, variant: keyof Attachment['keys']) =>
  useSyncExternalStore(subscribeToAttachments, () => (attachmentId ? (findAttachmentInCache(attachmentId)?.keys[variant] ?? null) : null));

export const useCachedAttachment = (attachmentId: string) => useSyncExternalStore(subscribeToAttachments, () => findAttachmentInCache(attachmentId));

/** Empty for a row this browser tab does not hold and for a stored file nobody replaced: a row that arrives later changes nothing. */
const fileVersionOf = (attachmentId: string) => {
  const row = findAttachmentInCache(attachmentId);
  return row ? `${row.fileReplacedAt ?? ''}${isPendingUpload(row) ? '*' : ''}` : '';
};

/** One string for the files of `attachmentIds`: it changes when one is replaced, here or elsewhere, or reaches storage. */
export const useCachedFileVersions = (attachmentIds: readonly string[]) =>
  useSyncExternalStore(subscribeToAttachments, () => attachmentIds.map(fileVersionOf).join('|'));

/** Enough for a bar a tenth of a second over a minute, and for any width a waveform draws. */
const waveformLevelCount = 600;
const waveformSchema = z.array(z.number().min(0).max(1));

/** An audio file's levels from 0 to 1, null without a waveform file; a visitor passes the URL its share signed. */
export const waveformQueryOptions = (attachmentId: string, signedUrl?: string) =>
  queryOptions({
    // A replaced file brings a waveform file of its own.
    queryKey: [...keys.all, 'waveform', attachmentId, findAttachmentInCache(attachmentId)?.keys.waveform ?? null],
    queryFn: async ({ signal }) => {
      const row = signedUrl ? null : findAttachmentInCache(attachmentId);
      const url = signedUrl ?? (row?.keys.waveform ? await getCloudUrl(row, 'waveform') : null);
      if (!url) return null;
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`Waveform of ${attachmentId} answered ${response.status}`);
      const parsed = waveformSchema.safeParse(parseJson(await response.text()));
      if (!parsed.success) throw new Error(`Waveform of ${attachmentId} is no list of amplitudes`);
      const amplitudes = parsed.data.length > waveformLevelCount ? poolLevels(parsed.data, waveformLevelCount) : parsed.data;
      return amplitudes.map((amplitude) => (amplitude === 0 ? 0 : levelOfDecibels(20 * Math.log10(amplitude))));
    },
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Reads the cache first; null when the attachment is gone or denied. */
export const fetchAttachment = (tenantId: string, organizationId: string, id: string) =>
  queryClient
    .query({
      ...attachmentQueryOptions(tenantId, organizationId, id),
      staleTime: 'static',
      meta: { suppressGlobalErrorToast: ({ status }) => status === 403 || status === 404 },
    })
    .catch((error) => {
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
      throw error;
    });

export const useGroupAttachments = (tenantId: string | undefined, organizationId: string | undefined, groupId: string | undefined) => {
  const canonical = attachmentsCanonicalOptions({ organizationId: organizationId ?? '', tenantId: tenantId ?? '' });
  const { data } = useQuery({
    ...canonical,
    queryFn: tenantId && organizationId && groupId ? canonical.queryFn : skipToken,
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

/** Callbacks read the organization from the variables: `onMutate` does not run again on an offline replay. */
export const attachmentCreateOptions: UseMutationOptions<CreateData, ApiError, CreateAttachmentVars, { optimisticAttachments: OrgRow[] }> = {
  mutationKey: keys.create,
  scope: syncWriteScope,
  mutationFn: createAttachmentsMutationFn,
  meta: { suppressGlobalErrorToast: true },
  onMutate: ({ tenantId, organizationId, data }) => {
    const optimisticAttachments = data.map((attachment) => createOptimisticRow(zAttachment, { ...attachment, tenantId, organizationId }));
    writeRows(optimisticAttachments, canonicalListKey(organizationId));
    return { optimisticAttachments };
  },
  onError: (error, { organizationId }, context) => {
    handleError('create', error);
    removeCreatedRows('attachment', organizationId, context?.optimisticAttachments);
  },
  onSuccess: ({ results }, { organizationId }, context) =>
    writeCreatedRows('attachment', organizationId, {
      stored: results,
      optimistic: context?.optimisticAttachments,
      spanningList: canonicalListKey(organizationId),
    }),
  onSettled: (_data, error, variables) => {
    if (error) invalidateOrgLists(variables.organizationId);
  },
};

const attachmentUpdateOptions = productUpdateOptions({
  keys,
  single: updateAttachmentMutationFn,
  many: batchUpdateAttachmentsMutationFn,
  batchable: (ops) => !('description' in ops),
});

export const attachmentDeleteOptions = productDeleteOptions({ keys, send: deleteAttachmentsMutationFn });

/** No global toast: an address the API reads no page at is imported as its file. */
export const resolveLinkCardOptions = mutationOptions<ResolveLinkCardResponse, ApiError, MutationData<ResolveLinkCardData>>({
  mutationKey: ['linkCards', 'resolve'],
  mutationFn: ({ path, body }) => resolveLinkCard({ path, body }),
  meta: { suppressGlobalErrorToast: true },
});

export const useAttachmentCreateMutation = (tenantId: string, organizationId: string) => {
  const mutation = useMutation(attachmentCreateOptions);

  const toVariables = (data: CreateAttachmentInput): CreateAttachmentVars => ({ tenantId, organizationId, data, stx: createStxForCreate() });
  return withVariablesFrom(mutation, toVariables);
};

export const useAttachmentUpdateMutation = (tenantId: string, organizationId: string) => {
  const mutation = useMutation(attachmentUpdateOptions);

  return withVariablesFrom(mutation, ({ id, ops }: UpdateAttachmentVars) => productUpdateVariables({ tenantId, organizationId }, id, ops));
};

/** The answer's link is the caller's to keep. */
export const useAttachmentShareMutation = () =>
  useMutation<ShareData, ApiError, ShareAttachmentVars>({
    ...shareMutationOptions,
    mutationFn: shareAttachmentMutationFn,
    onSuccess: ({ attachment }) => writeAnsweredRow(attachment, { mutatedKeys: shareFieldKeys }),
  });

export const useAttachmentUnshareMutation = () =>
  useMutation<Attachment, ApiError, ShareAttachmentVars>({
    ...shareMutationOptions,
    mutationFn: unshareAttachmentMutationFn,
    onSuccess: (attachment) => writeAnsweredRow(attachment, { mutatedKeys: shareFieldKeys }),
  });

export const useSharedAttachment = ({ tenantId, linkCode }: VisitorViewProps) =>
  useQuery({
    ...useVisitorQueryOptions('attachment'),
    queryFn: ({ signal }) => openAttachmentShare({ path: { tenantId }, body: { linkCode }, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** A URL signed under a share expires after 15 minutes at most. */
const shareResignMs = 10 * 60 * 1000;

/** Signs attachments of a shared row of any type: the share's own file, or the files that are part of it. */
export const useSharedAttachmentUrls = (
  { tenantId, entityType, linkCode }: VisitorViewProps,
  attachmentId: string,
  variants: OpenAttachmentShareResponse['variants'],
) =>
  useQuery({
    ...useVisitorQueryOptions('attachment-urls'),
    queryFn: ({ signal }) =>
      presignAttachmentShareUrls({
        path: { tenantId },
        body: { linkCode, entityType, items: variants.map((variant) => ({ attachmentId, variant })) },
        signal,
      }),
    staleTime: shareResignMs,
    refetchInterval: shareResignMs,
    refetchOnWindowFocus: true,
  });

/** A row whose create never left the device leaves the cache without a request, its stored file with it. */
export const prepareAttachmentDelete = (context: QueryOrgContext, attachments: Attachment[]): DeleteAttachmentVars | null => {
  const variables = productDeleteVariables(context, attachments);
  const sentIds = new Set(variables?.rows.map(({ id }) => id));
  removeStoredFiles(attachments.flatMap(({ id }) => (sentIds.has(id) ? [] : [id])));
  return variables;
};

export const useAttachmentDeleteMutation = (tenantId: string, organizationId: string) => {
  const mutation = useMutation(attachmentDeleteOptions);
  return withVariablesFrom(mutation, (attachments: Attachment[]) => prepareAttachmentDelete({ tenantId, organizationId }, attachments));
};

// Set when the module loads, before the cache restore hydrates a queued mutation.
setDetailQueryDefaults('attachment', ({ id, ...path }) => getAttachment({ path: { ...path, attachmentId: id } }));

queryClient.setMutationDefaults(keys.create, attachmentCreateOptions);
queryClient.setMutationDefaults(keys.update, attachmentUpdateOptions);
queryClient.setMutationDefaults(keys.delete, attachmentDeleteOptions);

// Version 2 of a create sends each row's `size` as a byte count; a bundle of version 1 queued it as a string.
registerVariablesVersion(keys.create, 2, (variables) => {
  if (typeof variables !== 'object' || variables === null || !('data' in variables) || !Array.isArray(variables.data)) return null;
  const data = variables.data.map((row: unknown) =>
    typeof row === 'object' && row !== null && 'size' in row && typeof row.size === 'string' ? { ...row, size: Number(row.size) } : row,
  );
  return { ...variables, data };
});

// A placeholder turns into its file once a row with stored keys reaches the cache.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.query.queryKey[0] !== 'attachment' || !hasPendingUploads()) return;
  clearStoredUploads((id) => {
    const row = findAttachmentInCache(id);
    return !!row && !isPendingUpload(row);
  });
});
