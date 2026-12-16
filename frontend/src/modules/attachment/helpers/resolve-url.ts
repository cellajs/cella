// review:unreviewed

import type { Attachment } from 'sdk';
import { parseMediaRef } from 'shared/documents/media-ref';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import { systemUploadPrefix } from 'shared/upload-visibility';
import { type CloudFileVariant, getCloudUrl, getPublicFileUrl, getVariantKey } from '~/modules/attachment/file-url';
import { isPendingUpload, markPendingUpload, PendingUploadError } from '~/modules/attachment/helpers/pending-uploads';
import type { BlobVariant } from '~/modules/attachment/offline/attachments-db';
import { downloadService } from '~/modules/attachment/offline/download-service';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { getPresignedUrlBatched, PresignRejectedError } from '~/modules/attachment/presign-batch';
import { fetchAttachment, findAttachmentInCache } from '~/modules/attachment/query';
import { userStore } from '~/modules/user/user-store';

interface ResolvedUrl {
  url: string;
  isLocal: boolean;
  variant: BlobVariant | null;
  /** The converted variant's type; null when `url` serves any other variant. */
  convertedContentType: string | null;
}

/** Fields that build a URL without a cache lookup. */
export type AttachmentMeta = Pick<Attachment, 'keys' | 'publicBucket' | 'organizationId' | 'tenantId'> &
  Partial<Pick<Attachment, 'createdBy' | 'convertedContentType'>>;

/**
 * Local blob first, then cloud; throws `PendingUploadError` for a file only on its uploader's device.
 * @param preferredVariant Falls back to the original when the file has no such variant.
 */
export async function resolveAttachmentUrl(
  attachmentId: string,
  attachment: AttachmentMeta | null,
  preferredVariant: BlobVariant,
): Promise<ResolvedUrl | null> {
  const localResult = await attachmentStorage.createBlobUrlWithVariant(attachmentId, preferredVariant, true);
  if (localResult) {
    const { url, actualVariant, contentType } = localResult;
    return { url, isLocal: true, variant: actualVariant, convertedContentType: actualVariant === 'converted' ? contentType : null };
  }

  const meta = attachment ?? findAttachmentInCache(attachmentId);
  if (!meta) return null;

  if (isPendingUpload(meta)) {
    markPendingUpload(attachmentId, meta.createdBy ?? findAttachmentInCache(attachmentId)?.createdBy ?? null);
    throw new PendingUploadError(attachmentId);
  }

  // Requested variant only when its key exists; private files pass id + variant since client keys are not trusted.
  const effectiveVariant = preferredVariant !== 'raw' && getVariantKey(meta, preferredVariant) ? preferredVariant : 'original';
  const fileUrl = await getCloudUrl({ ...meta, id: attachmentId }, effectiveVariant);
  if (!fileUrl) return null;

  const fullAttachment = findAttachmentInCache(attachmentId);
  if (fullAttachment) void downloadService.queueForDownload([fullAttachment]);

  const convertedContentType = effectiveVariant === 'converted' ? (meta.convertedContentType ?? null) : null;
  return { url: fileUrl, isLocal: false, variant: null, convertedContentType };
}

/** Org context a block reference falls back to when the attachment isn't in cache. */
export interface RefContext {
  tenantId?: string;
  /** The document's media prefix: an organization id, or `systemUploadPrefix`, which names no organization. */
  organizationId?: string;
}

const signingScope = (cached: AttachmentMeta | undefined, ctx: RefContext) => {
  const tenantId = cached?.tenantId ?? ctx.tenantId;
  const organizationId = cached?.organizationId ?? (ctx.organizationId === systemUploadPrefix ? undefined : ctx.organizationId);
  return tenantId && organizationId ? { tenantId, organizationId } : null;
};

/** The type a signed URL pins for its file; null for a URL without one, and for a type the server signs as a download only. */
export const signedTypeOf = (url: string): string | null => {
  const type = URL.canParse(url) && new URL(url).searchParams.get('response-content-type');
  return type && type !== 'application/octet-stream' ? type : null;
};

/** Null for a row that is gone, denied, not uploaded yet, or without a preview. */
export async function resolvePreviewImageUrl(attachmentId: string, ctx: RefContext = {}): Promise<string | null> {
  const row = findAttachmentInCache(attachmentId);
  if (row && (!row.keys.preview || isPendingUpload(row))) return null;
  // No fallback: the stage after `preview` is the file itself, which an image cannot show.
  const local = await attachmentStorage.getSharedBlobUrl(attachmentId, 'preview', false);
  if (local) return local;
  if (row) return getCloudUrl(row, 'preview').catch(() => null);
  // An uncached row is not read: a visitor may not, and a file group would read one row per file.
  const scope = signingScope(undefined, ctx);
  const signed = scope && (await getPresignedUrlBatched(attachmentId, 'preview', scope.tenantId, scope.organizationId).catch(() => null));
  // A row without a preview is signed as its original, with the original's type.
  return signed && signedTypeOf(signed)?.startsWith('image/') ? signed : null;
}

/** The URL of the file as uploaded, never a display variant, which holds other bytes; '' when none resolves. */
export async function resolveOriginalFileUrl(props: { url: string; attachmentId?: string }, ctx: RefContext = {}): Promise<string> {
  const attachmentId = attachmentIdOf(props);
  if (!attachmentId) return resolveBlockNoteFileRef(props.url, ctx).catch(() => '');
  // The shared blob URL: a caller saves or reads the file once and has no moment to revoke a URL of its own
  const local = await attachmentStorage.getSharedBlobUrl(attachmentId, 'original', true);
  if (local) return local;
  const resolved = await resolveAttachmentUrl(attachmentId, null, 'original').catch(() => null);
  if (resolved || findAttachmentInCache(attachmentId)) return resolved?.url ?? '';
  const scope = signingScope(undefined, ctx);
  return scope ? getPresignedUrlBatched(attachmentId, 'original', scope.tenantId, scope.organizationId).catch(() => '') : '';
}

/** '' when the ref renders nothing; the storage service caches one blob URL per ref and alone revokes it. */
export async function resolveBlockNoteFileRef(ref: string, ctx: RefContext = {}): Promise<string> {
  // Stored documents and Yjs updates are client input: a non-string would reach the renderer coerced to a URL.
  if (typeof ref !== 'string' || !ref.length) return '';

  const media = parseMediaRef(ref, { organizationId: ctx.organizationId });
  if (media.kind === 'invalid') return '';
  if (media.kind === 'asset') return media.url;
  // Public keys already point at the preview key stored at upload time.
  if (media.kind === 'orgKey') return getPublicFileUrl(media.key);

  // Inline images use the mid-size preview; video, audio and documents keep the converted variant to stay playable.
  const cached = findAttachmentInCache(media.id);
  const variant: CloudFileVariant = cached?.contentType?.startsWith('image/') ? 'preview' : 'converted';

  const localUrl = await attachmentStorage.getSharedBlobUrl(media.id, variant, true);
  if (localUrl) return localUrl;

  if (cached && isPendingUpload(cached)) {
    markPendingUpload(media.id, cached.createdBy);
    return '';
  }

  const scope = signingScope(cached, ctx);
  if (!scope) {
    console.error('[BlockNote] Cannot resolve private file URL: no tenantId/organizationId for id:', media.id);
    return '';
  }
  const { tenantId, organizationId } = scope;

  // A row that is gone or denied renders nothing, like an invalid reference; a failed request stays an error.
  return getPresignedUrlBatched(media.id, variant, tenantId, organizationId).catch(async (error) => {
    if (!(error instanceof PresignRejectedError)) throw error;
    // Signed out, no row is readable: the read would answer 401.
    if (!userStore.getState().user) return '';
    // The permission-checked read tells a row not uploaded yet apart from a row gone or denied.
    const row = await fetchAttachment(tenantId, organizationId, media.id);
    if (row && isPendingUpload(row)) markPendingUpload(media.id, row.createdBy);
    return '';
  });
}
