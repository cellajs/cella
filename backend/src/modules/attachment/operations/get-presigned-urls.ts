import type { z } from '@hono/zod-openapi';
import { type Access, appConfig, checkAccessPerRow, isUnpublishedDraft, type ProductEntityType, type RowToCheck, rowToCheck } from 'shared';
import { isSignableKey, variantKeyOf } from 'shared/storage-key';
import type { ActorBinding, ActorContext, TenantDbContext } from '#/core/context';
import type { AttachmentModel } from '#/modules/attachment/attachment-db';
import { findLiveAttachmentsIn } from '#/modules/attachment/attachment-queries';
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
  rejectedIds: string[];
}

/**
 * The ids of the `rows` that `access` may read, system-admin bypass included: the set is the final verdict.
 * A draft is readable by its uploader alone, and a bound file only when `hosts` holds its host and `access` reads it.
 */
export function readableAttachmentIds(
  access: Access<ActorBinding>,
  rows: AttachmentModel[],
  hosts: ReadonlyMap<string, RowToCheck> = new Map(),
): Set<string> {
  const toCheck = rows.map((row) => rowToCheck('attachment', row));
  const results = checkAccessPerRow(access, 'read', toCheck, hosts);
  return new Set(rows.filter((row) => results.get(row.id)?.allowed === true).map((row) => row.id));
}

/** A preview or thumbnail is an image the pipeline wrote, typed by its key's extension. */
const declaredTypeOf = (attachment: AttachmentModel, variant: AttachmentVariant): string | null => {
  const key = attachment.keys[variant];
  if (key === undefined || variant === 'original') return attachment.contentType;
  if (variant === 'converted') return attachment.convertedContentType;
  return `image/${key.slice(key.lastIndexOf('.') + 1)}`;
};

const filenameOf = (attachment: AttachmentModel, variant: AttachmentVariant): string => {
  const extension = /\.[a-z0-9]+$/i.exec(attachment.keys[variant] ?? '')?.[0];
  if (variant === 'original' || !extension) return attachment.filename;
  return attachment.filename.replace(/(\.[^.]*)?$/, extension);
};

const idsOf = (items: PresignedUrlsBody['items']) => [...new Set(items.map((item) => item.attachmentId))];

/**
 * Signs the requested variants of the `readable` rows; `rejectedIds` never tells a missing id from a denied one.
 * @param lifetime - `getSignedUrlFromKey`'s default when absent.
 */
async function signFiles(
  rows: AttachmentModel[],
  items: PresignedUrlsBody['items'],
  readable: Set<string>,
  lifetime?: { expiresIn: number; signingDate: Date },
): Promise<PresignedUrlsResult> {
  const pairs = new Map<string, { attachmentId: string; variant: AttachmentVariant }>();
  for (const { attachmentId, variant } of items) pairs.set(`${attachmentId}:${variant}`, { attachmentId, variant });
  const ids = idsOf(items);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  // An id with any requested variant key outside its organization's storage is rejected whole, like a denied id.
  const unsignableIds = new Set(
    [...pairs.values()]
      .filter(({ attachmentId, variant }) => {
        const row = rowById.get(attachmentId);
        return row && !isSignableKey(variantKeyOf(row.keys, variant), row.bucketName, row.organizationId);
      })
      .map(({ attachmentId }) => attachmentId),
  );
  const isSignable = (id: string) => readable.has(id) && !unsignableIds.has(id);

  const allowedPairs = [...pairs.values()].flatMap((pair) => {
    const row = rowById.get(pair.attachmentId);
    return row && isSignable(pair.attachmentId) ? [{ ...pair, row }] : [];
  });
  const rejectedIds = ids.filter((id) => !isSignable(id));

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

  return { results: signed, rejectedIds };
}

/** Signs private-bucket download URLs for up to 50 attachments the caller may read. */
export async function getPresignedUrlsOp(ctx: ActorContext, { items }: PresignedUrlsBody): Promise<PresignedUrlsResult> {
  const { allowed, allowedIds } = await partitionByPermission(ctx, 'read', 'attachment', idsOf(items));
  return signFiles(allowed, items, new Set(allowedIds));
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
 * Signs only the files of the row a visitor's share code opens; no URL outlives the share's end.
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
  const found = await findLiveAttachmentsIn(readCtx, { ids: idsOf(items), tenantId: readCtx.var.tenantId, organizationId: row.organizationId });
  const files = found.filter(isFileOf(entityType, row));

  const signingDate = new Date();
  const untilEnd =
    typeof row.shareEndsAt === 'string' ? Math.floor((Date.parse(row.shareEndsAt) - signingDate.getTime()) / 1000) : Number.POSITIVE_INFINITY;
  const expiresIn = Math.min(shareUrlLifetimeSeconds, untilEnd);
  if (expiresIn < 1) return undefined;
  return signFiles(files, items, new Set(files.map((file) => file.id)), { expiresIn, signingDate });
}
