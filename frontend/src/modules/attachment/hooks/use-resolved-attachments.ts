// review:unreviewed

import i18n from 'i18next';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { getPendingUpload, PendingUploadError } from '~/modules/attachment/helpers/pending-uploads';
import { type AttachmentMeta, resolveAttachmentUrl } from '~/modules/attachment/helpers/resolve-url';
import { PresignRejectedError } from '~/modules/attachment/presign-batch';
import { findAttachmentInCache } from '~/modules/attachment/query';
import { productLink } from '~/modules/entities/product-link';

/** A carousel item with all of its attachment metadata or none. */
export type ResolvableItem = Partial<CarouselItemData> & { id: string } & (AttachmentMeta | { keys?: never });

/** Transient failures (blob mid-download, cache mid-sync) get a few retries before "not found". */
const resolveRetryLimit = 3;
const resolveRetryDelayMs = 600;

interface ResolvedAttachmentsResult {
  items: CarouselItemData[];
  isLoading: boolean;
  errorIds: string[];
}

/** A resolved URL with the type of what it serves: a local file can be the upload while its row names a converted copy. */
type ResolvedFile = Required<Pick<CarouselItemData, 'url' | 'isLocal' | 'convertedContentType'>>;

function buildItemData(item: ResolvableItem, file: ResolvedFile): CarouselItemData {
  const cached = findAttachmentInCache(item.id);
  const row = item.keys ? item : cached;
  return {
    id: item.id,
    ...file,
    original: { url: item.id, attachmentId: item.id, context: { tenantId: row?.tenantId, organizationId: row?.organizationId } },
    name: item.name ?? cached?.name ?? item.filename ?? i18n.t('c:attachment'),
    filename: item.filename ?? cached?.filename,
    contentType: item.contentType ?? cached?.contentType,
    description: item.description ?? cached?.description ?? null,
    link: cached && productLink('attachment', cached),
  };
}

export function useResolvedAttachments(items: ResolvableItem[]): ResolvedAttachmentsResult {
  const [resolvedItems, setResolvedItems] = useState<CarouselItemData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorIds, setErrorIds] = useState<string[]>([]);
  // The items key the results belong to: a render with new items reads as loading, not as the old items' errors.
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);
  const blobFilesRef = useRef<Map<string, ResolvedFile>>(new Map());

  // `keys.original` is part of the key: an id-only item resolves again once a fetched row brings its keys.
  const itemsKey = items.map((item) => `${item.id}:${item.url ?? ''}:${item.keys?.original ?? ''}`).join(',');
  // Bumped to re-run resolution after a transient failure; the count restarts when the item set changes.
  const [retrySignal, setRetrySignal] = useState(0);
  const retryRef = useRef({ itemsKey, count: 0 });

  // `itemsKey` names the item set: a new `items` array of the same set resolves nothing again
  const resolveItems = useEffectEvent(() => {
    if (retryRef.current.itemsKey !== itemsKey) retryRef.current = { itemsKey, count: 0 };
    if (!items.length) {
      setResolvedItems([]);
      setIsLoading(false);
      setErrorIds([]);
      setResolvedKey(itemsKey);
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const resolveAll = async () => {
      if (!resolvedItems.length) setIsLoading(true);

      const newBlobFiles = new Map<string, ResolvedFile>();

      // Items resolve concurrently so cloud misses coalesce into one presign batch, each catching its own failure.
      type Outcome = { data: CarouselItemData } | { errorId: string; permanent: boolean };
      const outcomes: Outcome[] = await Promise.all(
        items.map(async (item): Promise<Outcome> => {
          if (item.url) {
            const { url, convertedContentType = null } = item;
            return { data: buildItemData(item, { url, isLocal: url.startsWith('blob:'), convertedContentType }) };
          }

          // A link holds no file to resolve: its slide shows the card.
          const linkCard = item.linkCard ?? findAttachmentInCache(item.id)?.linkCard;
          if (linkCard) return { data: { ...buildItemData(item, { url: '', isLocal: false, convertedContentType: null }), linkCard } };

          // The list cache holds fresher metadata; group and single items carry full keys as fallback.
          const cachedMeta = findAttachmentInCache(item.id);
          const itemWithKey = item.keys?.original ? item : null;
          const meta = cachedMeta ?? itemWithKey;

          // Reuse existing blob URL to avoid revoking URLs still shown in <img> elements; a replaced file resolves anew.
          const fileKey = `${item.id}:${meta?.keys.original ?? ''}`;
          const existingFile = blobFilesRef.current.get(fileKey);
          if (existingFile) {
            newBlobFiles.set(fileKey, existingFile);
            return { data: buildItemData(item, existingFile) };
          }

          try {
            const result = await resolveAttachmentUrl(item.id, meta, 'converted');
            if (result) {
              const { url, isLocal, convertedContentType } = result;
              const file = { url, isLocal, convertedContentType };
              if (isLocal) newBlobFiles.set(fileKey, file);
              return { data: buildItemData(item, file) };
            }
            // The logged flags tell a cache miss (both false) from a row with no cloud key whose local blob is gone.
            console.warn(
              `[useResolvedAttachments] Unresolvable attachment ${item.id} (no local blob and no cloud URL, ` +
                `cachedMeta=${!!cachedMeta}, itemKey=${!!itemWithKey})`,
            );
            return { errorId: item.id, permanent: false };
          } catch (error) {
            if (error instanceof PendingUploadError) {
              const data = buildItemData(item, { url: '', isLocal: false, convertedContentType: null });
              return { data: { ...data, pendingUpload: getPendingUpload(item.id) } };
            }
            console.error(`Failed to resolve URL for attachment ${item.id}:`, error);
            // A server-rejected id (denied or deleted) will not change on retry.
            return { errorId: item.id, permanent: error instanceof PresignRejectedError };
          }
        }),
      );

      if (cancelled) return;
      const resolved = outcomes.flatMap((outcome) => ('data' in outcome ? [outcome.data] : []));
      const errors = outcomes.flatMap((outcome) => ('errorId' in outcome ? [outcome.errorId] : []));
      const hasTransientErrors = outcomes.some((outcome) => 'errorId' in outcome && !outcome.permanent);

      for (const [fileKey, file] of blobFilesRef.current) {
        if (!newBlobFiles.has(fileKey)) URL.revokeObjectURL(file.url);
      }
      blobFilesRef.current = newBlobFiles;
      setResolvedItems(resolved);
      setErrorIds(errors);
      setIsLoading(false);
      setResolvedKey(itemsKey);

      if (hasTransientErrors && retryRef.current.count < resolveRetryLimit) {
        retryRef.current.count += 1;
        retryTimer = setTimeout(() => setRetrySignal((signal) => signal + 1), resolveRetryDelayMs);
      }
    };

    void resolveAll();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  });
  useEffect(() => resolveItems(), [itemsKey, retrySignal]);

  useEffect(() => {
    return () => {
      for (const file of blobFilesRef.current.values()) URL.revokeObjectURL(file.url);
      blobFilesRef.current.clear();
    };
  }, []);

  // Name and description follow the input items live: the items key covers only what resolves a URL.
  const liveRows = resolvedItems.map((resolved) => {
    const item = items.find(({ id }) => id === resolved.id);
    return { ...resolved, name: item?.name ?? resolved.name, description: item?.description ?? resolved.description };
  });

  return { items: liveRows, isLoading: isLoading || resolvedKey !== itemsKey, errorIds };
}
