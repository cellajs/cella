// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { type Access, appConfig, isUnpublishedDraft, type ProductEntityType } from 'shared';
import { isSignableKey, variantKeyOf } from 'shared/storage-key';
import type { ActorContext, TenantDbContext } from '#/core/context';
import type { AttachmentModel } from '#/modules/attachment/attachment-db';
import { findAttachmentsByIds } from '#/modules/attachment/attachment-queries';
import type {
  attachmentPresignedUrlSchema,
  attachmentPresignedUrlsBodySchema,
  attachmentVariantSchema,
} from '#/modules/attachment/attachment-schema';
import { getSignedUrlFromKey, shareUrlLifetimeSeconds } from '#/modules/attachment/helpers/signed-url';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { partitionByPermission } from '#/permissions/split-by-permission';

type PresignedUrlsBody = z.infer<typeof attachmentPresignedUrlsBodySchema>;
type PresignedUrlItem = z.infer<typeof attachmentPresignedUrlSchema>;
type AttachmentVariant = z.infer<typeof attachmentVariantSchema>;

interface PresignedUrlsResult {
  results: PresignedUrlItem[];
  refusedIds: string[];
}

/** A preview or thumbnail is an image the pipeline wrote, typed by its key's extension; a waveform is JSON, which downloads. */
const declaredTypeOf = (attachment: AttachmentModel, variant: AttachmentVariant): string | null => {
  const key = attachment.keys[variant];
  if (key === undefined || variant === 'original') return attachment.contentType;
  if (variant === 'converted') return attachment.convertedContentType;
  if (variant === 'waveform') return 'application/json';
  return `image/${key.slice(key.lastIndexOf('.') + 1)}`;
};

const filenameOf = (attachment: AttachmentModel, variant: AttachmentVariant): string => {
  const extension = /\.[a-z0-9]+$/i.exec(attachment.keys[variant] ?? '')?.[0];
  if (variant === 'original' || !extension) return attachment.filename;
  return attachment.filename.replace(/(\.[^.]*)?$/, extension);
};

const idsOf = (items: PresignedUrlsBody['items']) => [...new Set(items.map((item) => item.attachmentId))];

/**
 * Signs the requested variants of the `rows`, each one the caller may read; `refusedIds` never tells a missing id from a denied one.
 * @param lifetime - `getSignedUrlFromKey`'s default when absent.
 */
async function signFiles(
  rows: AttachmentModel[],
  items: PresignedUrlsBody['items'],
  lifetime?: { expiresIn: number; signingDate: Date },
): Promise<PresignedUrlsResult> {
  const pairs = new Map<string, { attachmentId: string; variant: AttachmentVariant }>();
  for (const { attachmentId, variant } of items) pairs.set(`${attachmentId}:${variant}`, { attachmentId, variant });
  const ids = idsOf(items);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  // An id with any requested variant key outside its organization's storage is refused whole, like a denied id.
  const unsignableIds = new Set(
    [...pairs.values()]
      .filter(({ attachmentId, variant }) => {
        const row = rowById.get(attachmentId);
        return row && !isSignableKey(variantKeyOf(row.keys, variant), row.bucketName, row.organizationId);
      })
      .map(({ attachmentId }) => attachmentId),
  );
  const isSignable = (id: string) => rowById.has(id) && !unsignableIds.has(id);

  const allowedPairs = [...pairs.values()].flatMap((pair) => {
    const row = rowById.get(pair.attachmentId);
    return row && isSignable(pair.attachmentId) ? [{ ...pair, row }] : [];
  });
  const refusedIds = ids.filter((id) => !isSignable(id));

  const signed = await Promise.all(
    allowedPairs.map(async ({ attachmentId, variant, row }) => {
      const url = await getSignedUrlFromKey(variantKeyOf(row.keys, variant), {
        bucketName: row.bucketName,
        contentType: declaredTypeOf(row, variant),
        filename: filenameOf(row, variant),
        ...lifetime,
      });
      return { attachmentId, variant, url };
    }),
  );

  return { results: signed, refusedIds };
}

/** Signs private-bucket download URLs for up to 50 attachments the caller may read. */
export async function getPresignedUrlsOp(ctx: ActorContext, { items }: PresignedUrlsBody): Promise<PresignedUrlsResult> {
  const { allowed } = await partitionByPermission(ctx, 'read', 'attachment', idsOf(items));
  return signFiles(allowed, items);
}

/** Whether `attachment` is the shared `row`, bound to it or listed in its `owned` embedding; a draft never is. */
const isFileOf = (entityType: ProductEntityType, row: Record<string, unknown> & { id: string }) => (attachment: AttachmentModel) => {
  if (isUnpublishedDraft(attachment)) return false;
  const fields: Record<string, unknown> = attachment;
  const embeds = (hostColumn: string) => {
    const ids = row[hostColumn];
    return Array.isArray(ids) && ids.includes(attachment.id);
  };
  return (
    (entityType === 'attachment' && attachment.id === row.id) ||
    appConfig.productBindings.some(
      ({ boundProductType, hostProductType, column }) =>
        boundProductType === 'attachment' && hostProductType === entityType && fields[column] === row.id,
    ) ||
    appConfig.productEmbeddings.some(
      ({ embeddedProductType, hostProductType, hostColumn, lifecycle }) =>
        embeddedProductType === 'attachment' && hostProductType === entityType && lifecycle === 'owned' && embeds(hostColumn),
    )
  );
};

/**
 * Signs only the files of the shared row whose link code a visitor presents; no URL outlives the share's end.
 * @returns Undefined when the code opens no row of `entityType` in the tenant, or the share ends within a second.
 */
export async function presignSharedFilesOp(
  readCtx: TenantDbContext,
  entityType: ProductEntityType,
  access: Access,
  { items }: PresignedUrlsBody,
): Promise<PresignedUrlsResult | undefined> {
  const row = await readSharedRow(readCtx, entityType, access);
  if (!row || typeof row.organizationId !== 'string') return undefined;
  const found = await findAttachmentsByIds({ var: { ...readCtx.var, organizationId: row.organizationId } }, { ids: idsOf(items) });
  const files = found.filter(isFileOf(entityType, row));

  const signingDate = new Date();
  const untilEnd =
    typeof row.shareEndsAt === 'string' ? Math.floor((Date.parse(row.shareEndsAt) - signingDate.getTime()) / 1000) : Number.POSITIVE_INFINITY;
  const expiresIn = Math.min(shareUrlLifetimeSeconds, untilEnd);
  if (expiresIn < 1) return undefined;
  return signFiles(files, items, { expiresIn, signingDate });
}
