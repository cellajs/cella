import type { z } from '@hono/zod-openapi';
import {
  type Access,
  appConfig,
  buildSubjectFromEntity,
  checkAccessBatch,
  draftVisibleTo,
  isUnpublishedDraft,
  type ProductEntityType,
  type SubjectForPermission,
} from 'shared';
import { isSignableKey, variantKeyOf } from 'shared/storage-key';
import type { ActorBinding, ActorContext, TenantDbContext } from '#/core/context';
import { publicTenantRead, tenantRead } from '#/db/tenant-context';
import type { AttachmentModel } from '#/modules/attachment/attachment-db';
import { findAttachmentsByIds, findLiveAttachmentsIn } from '#/modules/attachment/attachment-queries';
import type {
  attachmentPresignedUrlSchema,
  attachmentPresignedUrlsBodySchema,
  attachmentVariantSchema,
} from '#/modules/attachment/attachment-schema';
import { getSignedUrlFromKey } from '#/modules/attachment/helpers/signed-url';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { accessFrom } from '#/permissions/access';
import { findBoundHosts } from '#/permissions/bound-hosts';

type PresignedUrlsBody = z.infer<typeof attachmentPresignedUrlsBodySchema>;
type PresignedUrlItem = z.infer<typeof attachmentPresignedUrlSchema>;
type AttachmentVariant = z.infer<typeof attachmentVariantSchema>;

interface PresignedUrlsResult {
  results: PresignedUrlItem[];
  rejectedIds: string[];
}

/**
 * The ids of the `rows` that `access` may read, in one permission check: a draft reads for its uploader alone, and a
 * bound file where its host in `hosts` reads, none without. The access carries the system-admin bypass, so the set is
 * the final verdict.
 */
export function readableAttachmentIds(
  access: Access<ActorBinding>,
  rows: AttachmentModel[],
  hosts: ReadonlyMap<string, SubjectForPermission> = new Map(),
): Set<string> {
  const actorId = 'visitor' in access ? null : access.actorId;
  const subjects = rows.filter((row) => draftVisibleTo(row, actorId)).map((row) => buildSubjectFromEntity('attachment', row));
  const results = checkAccessBatch(access, 'read', subjects, hosts);
  return new Set(rows.filter((row) => results.get(row.id)?.allowed === true).map((row) => row.id));
}

/**
 * The declared type of the object a variant resolves to: the row's for an original or a converted file; a preview or
 * thumbnail is an image the pipeline wrote, typed by its key's extension.
 */
const declaredTypeOf = (attachment: AttachmentModel, variant: AttachmentVariant): string | null => {
  const key = attachment.keys[variant];
  if (key === undefined || variant === 'original') return attachment.contentType;
  if (variant === 'converted') return attachment.convertedContentType;
  return `image/${key.slice(key.lastIndexOf('.') + 1)}`;
};

/** The name a download saves under: the row's filename, with the extension of the file the pipeline wrote for a variant. */
const filenameOf = (attachment: AttachmentModel, variant: AttachmentVariant): string => {
  const extension = /\.[a-z0-9]+$/i.exec(attachment.keys[variant] ?? '')?.[0];
  if (variant === 'original' || !extension) return attachment.filename;
  return attachment.filename.replace(/(\.[^.]*)?$/, extension);
};

const idsOf = (items: PresignedUrlsBody['items']) => [...new Set(items.map((item) => item.attachmentId))];

/**
 * Signs the requested variants of the `rows` that `access` may read, in one permission check before anything is
 * signed. Missing and denied ids merge into one `rejectedIds` list, so the response is not an existence oracle, and it
 * succeeds even when every item is rejected.
 */
const signReadable = (
  access: Access<ActorBinding>,
  rows: AttachmentModel[],
  items: PresignedUrlsBody['items'],
  hosts?: ReadonlyMap<string, SubjectForPermission>,
): Promise<PresignedUrlsResult> => signFiles(rows, items, readableAttachmentIds(access, rows, hosts));

/** Signs the requested variants of the `rows` whose ids are `readable`, as `signReadable` does once it decided. */
async function signFiles(rows: AttachmentModel[], items: PresignedUrlsBody['items'], readable: Set<string>): Promise<PresignedUrlsResult> {
  const pairs = new Map<string, { attachmentId: string; variant: AttachmentVariant }>();
  for (const { attachmentId, variant } of items) pairs.set(`${attachmentId}:${variant}`, { attachmentId, variant });
  const ids = idsOf(items);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  // A row naming storage outside its organization is refused like a denied one, whatever wrote it: an id is signed
  // for every requested variant or rejected whole.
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
      });
      return { attachmentId, variant, url };
    }),
  );

  return { results: signed, rejectedIds };
}

/** Signs private-bucket download URLs for up to 50 attachments the caller may read; the rows resolve under tenant RLS. */
export async function getPresignedUrlsOp(ctx: ActorContext, { items }: PresignedUrlsBody): Promise<PresignedUrlsResult> {
  const { rows, hosts } = await tenantRead(ctx, async (readCtx) => {
    const rows = await findAttachmentsByIds(readCtx, { ids: idsOf(items) });
    const hosts = await findBoundHosts(
      readCtx,
      rows.map((row) => buildSubjectFromEntity('attachment', row)),
    );
    return { rows, hosts };
  });
  return signReadable(accessFrom(ctx), rows, items, hosts);
}

/**
 * `getPresignedUrlsOp` for a caller without a sign-in: the rows are read in the organization the URL names, under its
 * tenant's RLS, and the engine decides as for any anonymous reader, whom the row's own `public` flag and the entity's
 * `publicRead()` grant alone let in. Without that grant, or in a tenant no public read serves (`publicTenantRead`),
 * every id is rejected.
 */
export async function getPublicPresignedUrlsOp(
  { tenantId, organizationId }: { tenantId: string; organizationId: string },
  { items }: PresignedUrlsBody,
): Promise<PresignedUrlsResult> {
  const ids = idsOf(items);
  const rows = await publicTenantRead(tenantId, (readCtx) => findLiveAttachmentsIn(readCtx, { ids, tenantId, organizationId }));
  if (!rows) return { results: [], rejectedIds: ids };
  return signReadable(accessFrom({ var: {} }), rows, items);
}

/**
 * Whether `attachment` is a file of the shared `row` of `entityType`: the row itself, an attachment bound to it, or one
 * its owned embedding lists. A published one alone: a draft is its uploader's.
 */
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
 * `getPresignedUrlsOp` for a visitor who presents a share code: signs only the files of the row it opens (`isFileOf`),
 * in its organization, and rejects every other id.
 * @returns Undefined when the code opens no row of `entityType` in the tenant `readCtx` reads.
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
  return signFiles(files, items, new Set(files.map((file) => file.id)));
}
