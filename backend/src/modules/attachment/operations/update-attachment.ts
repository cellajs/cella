// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { deriveDescription } from 'shared/documents/derive-description-core';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { requireNoWriteBetween, requirePreconditionsChecked } from '#/core/preconditions';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { type AttachmentModel, attachmentsTable } from '#/modules/attachment/attachment-db';
import { updateAttachment } from '#/modules/attachment/attachment-queries';
import { type attachmentBatchUpdateBodySchema, attachmentContract, type attachmentUpdateStxBodySchema } from '#/modules/attachment/attachment-schema';
import { type RowWrite, updateProductsOp } from '#/modules/entities/operations/update-products';
import { getValidProduct } from '#/permissions/get-valid-product';
import { log } from '#/utils/logger';

type UpdateAttachmentInput = z.infer<typeof attachmentUpdateStxBodySchema>;

/**
 * Writes one attachment's update in the enclosing transaction, to a row it read locked and checked.
 * @throws AppError 400 for a description with media outside the organization.
 * @throws AppError 412 when another write came between the precondition check and the update.
 * @throws AppError 404 when the update matched no row.
 */
async function writeAttachmentUpdate(
  txCtx: ActorContext,
  entity: AttachmentModel,
  { ops: rawOps, stx }: UpdateAttachmentInput,
): Promise<RowWrite<AttachmentModel>> {
  attachmentContract.requireBlockFields(rawOps, entity.organizationId);

  const resolved = await attachmentContract.resolveUpdateOps(txCtx, entity, rawOps, stx);
  // A write that accepts no field leaves the row as stored: no stamps, no change for CDC.
  if (!resolved.changed) return null;

  const values = {
    ...resolved.values,
    stx: resolved.stx,
    // A changed document re-derives the search column, on client edits and Yjs materializations alike.
    ...(resolved.values.description !== undefined ? { keywords: deriveDescription(resolved.values.description).keywords } : {}),
    ...updateStamps(txCtx.var.actor.id),
  };
  const updated = await updateAttachment(txCtx, { id: entity.id, values });
  if (!updated) {
    requireNoWriteBetween(txCtx, 'attachment', entity.id);
    throw new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
  }
  return { updated, changedFields: resolved.acceptedFieldNames };
}

/** Updates one attachment; it is also the Yjs materializer for a description the relay posts. */
export async function updateAttachmentOp(ctx: ActorContext, id: string, input: UpdateAttachmentInput) {
  const { attachment, written } = await tenantWrite(ctx, async (txCtx) => {
    // Locked: the merge below starts from this row, so no other write may commit between the read and the update.
    const { entity } = await getValidProduct(txCtx, id, 'attachment', 'update', { forUpdate: true });

    const write = await writeAttachmentUpdate(txCtx, entity, input);
    if (!write) {
      requirePreconditionsChecked(txCtx, 'attachment');
      return { attachment: entity, written: false };
    }

    // Inside the transaction; the yjs module reads `changedFields` for the fields this write wrote.
    await dispatchMutation(txCtx, 'attachment.updated', { before: [entity], after: [write.updated], changedFields: [write.changedFields] });
    return { attachment: write.updated, written: true };
  });

  if (written) log.info('Attachment updated', { attachmentId: attachment.id });

  // Writers resolved by id: the context carries an actor id, not a user row to stub from.
  return withActorRef(ctx, servedRow(attachmentsTable, attachment));
}

/** Updates the attachments of a batch the caller may update, each as {@link updateAttachmentOp} writes it. */
export async function batchUpdateAttachmentsOp(ctx: ActorContext, items: z.infer<typeof attachmentBatchUpdateBodySchema>) {
  const { results, refusedIds } = await updateProductsOp(ctx, { entityType: 'attachment', items, writeRow: writeAttachmentUpdate });
  return {
    results: await withActorRefs(
      ctx,
      results.map((row) => servedRow(attachmentsTable, row)),
    ),
    refusedIds,
  };
}
