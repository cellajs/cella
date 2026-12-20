// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { hasCloudFile, isSignableKey } from 'shared/storage-key';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { deleteStoredObjects, isObjectStorageConfigured } from '#/lib/object-storage';
import { withActorRef } from '#/modules/actors/actor-refs';
import { type AttachmentModel, attachmentsTable } from '#/modules/attachment/attachment-db';
import { updateAttachment } from '#/modules/attachment/attachment-queries';
import type { AttachmentResponse, attachmentReplaceFileBodySchema } from '#/modules/attachment/attachment-schema';
import { namesUploaderStorage, sameKeys } from '#/modules/attachment/helpers/storage-key';
import { storedFileSize } from '#/modules/attachment/helpers/stored-file';
import { findNamedFileKeys } from '#/modules/entities/entities-queries';
import { getValidProduct } from '#/permissions/get-valid-product';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** Why a row's file takes no other: a link stores none, an offline upload's is not stored yet, a public file's URL stays cached. */
const refusalOf = (entity: AttachmentModel, replacesKey: string) => {
  if (!hasCloudFile(entity.keys)) return 'no_stored_file';
  if (entity.publicBucket) return 'public_file';
  // Someone else replaced the file since the client read the row: its edit was made on a file that is gone.
  return entity.keys.original === replacesKey ? null : 'file_changed';
};

/** A moment after the stored stamp, which the database refuses to move back; another API's clock may run behind this one. */
const stampAfter = (stored: string | null): string => {
  const now = getIsoDate();
  return stored && Date.parse(stored) >= Date.parse(now) ? new Date(Date.parse(stored) + 1).toISOString() : now;
};

/**
 * Stores another file under an attachment the caller may update, and deletes the file it gives up.
 * @throws AppError 400 for keys outside the caller's upload prefix, or that name no stored object.
 * @throws AppError 409 with a `reason`: `no_stored_file`, `public_file`, or `file_changed` for a file replaced since the client read it.
 */
export async function replaceAttachmentFileOp(
  ctx: ActorContext,
  id: string,
  { keys, replacesKey, filename, contentType, size, convertedContentType }: z.infer<typeof attachmentReplaceFileBodySchema>,
): Promise<AttachmentResponse> {
  const actorId = ctx.var.actor.id;

  const { attachment, written, released } = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, 'attachment', 'update', { forUpdate: true });

    // The new file is the caller's upload, whoever uploaded the one it replaces.
    if (!namesUploaderStorage(keys, entity.organizationId, actorId)) {
      throw new AppError(400, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'storage_key' } });
    }

    // A retry after a lost response finds its own keys stored.
    if (sameKeys(entity.keys, keys)) return { attachment: entity, written: false, released: [] };

    const reason = refusalOf(entity, replacesKey);
    if (reason) throw new AppError(409, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason } });

    const storedSize = await storedFileSize(keys, entity.bucketName);

    const updated = await updateAttachment(txCtx, {
      id,
      values: {
        keys,
        filename,
        contentType,
        size: storedSize ?? size,
        convertedContentType,
        fileReplacedAt: stampAfter(entity.fileReplacedAt),
        fileReplacedBy: actorId,
        ...updateStamps(actorId),
      },
    });
    if (!updated) throw new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
    // No field a client edits changed: the stored `stx` stays, and the event names no field.
    await dispatchMutation(txCtx, 'attachment.updated', { before: [entity], after: [updated] });

    const givenUp = Object.values(entity.keys).filter((key) => isSignableKey(key, entity.bucketName, entity.organizationId));
    const named = await findNamedFileKeys(txCtx, { tenantId: entity.tenantId, keys: givenUp });
    return { attachment: updated, written: true, released: givenUp.filter((key) => !named.has(key)) };
  });

  if (released.length > 0 && isObjectStorageConfigured()) {
    // The row's update queued the same keys: the hourly cleanup deletes what a failure leaves here.
    try {
      await deleteStoredObjects(attachment.bucketName, released);
    } catch (error) {
      log.error('Replaced file could not be deleted', { attachmentId: id, err: error });
    }
  }

  if (written) log.info('Attachment file replaced', { attachmentId: id });

  return withActorRef(ctx, servedRow(attachmentsTable, attachment));
}
