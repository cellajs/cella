// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { hasCloudFile } from 'shared/storage-key';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withActorRef } from '#/modules/actors/actor-refs';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { updateAttachment } from '#/modules/attachment/attachment-queries';
import {
  type AttachmentKeys,
  type AttachmentResponse,
  type attachmentLinkKeysBodySchema,
  attachmentVariantSchema,
} from '#/modules/attachment/attachment-schema';
import { namesUploaderStorage } from '#/modules/attachment/helpers/storage-key';
import { storedFileSize } from '#/modules/attachment/helpers/stored-file';
import { getValidProduct } from '#/permissions/get-valid-product';
import { log } from '#/utils/logger';

const sameKeys = (a: AttachmentKeys, b: AttachmentKeys) =>
  attachmentVariantSchema.options.every((variant) => (a[variant] ?? null) === (b[variant] ?? null));

/** Links the keys of a file uploaded after its row was created; only its uploader may, and stored keys never change. */
export async function linkAttachmentKeysOp(
  ctx: ActorContext,
  id: string,
  { keys, convertedContentType }: z.infer<typeof attachmentLinkKeysBodySchema>,
): Promise<AttachmentResponse> {
  const actorId = ctx.var.actor.id;

  const linkedRecord = await tenantWrite(ctx, async (txCtx) => {
    // Only the uploader links, and a file stored before its channel was archived still links: the read asks for `read`.
    const { entity } = await getValidProduct(txCtx, id, 'attachment', 'read', { forUpdate: true });

    // The bytes and the upload token are the uploader's, so no one else can name where they are stored.
    if (entity.createdBy !== actorId) throw new AppError(403, 'forbidden', 'warn', { entityType: 'attachment' });

    if (!namesUploaderStorage(keys, entity.organizationId, actorId)) {
      throw new AppError(400, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'storage_key' } });
    }

    if (hasCloudFile(entity.keys)) {
      // A retry after a lost response finds its own keys stored.
      if (sameKeys(entity.keys, keys)) return entity;
      throw new AppError(409, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'already_stored' } });
    }

    const storedSize = await storedFileSize(keys, entity.bucketName);

    const updated = await updateAttachment(txCtx, {
      id,
      values: {
        keys,
        ...(storedSize === null ? {} : { size: storedSize }),
        convertedContentType: convertedContentType || null,
        ...updateStamps(actorId),
      },
    });
    if (!updated) throw new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
    await dispatchMutation(txCtx, 'attachment.updated', { before: [entity], after: [updated] });
    return updated;
  });

  log.info('Attachment keys linked', { attachmentId: linkedRecord.id });

  return withActorRef(ctx, servedRow(attachmentsTable, linkedRecord));
}
