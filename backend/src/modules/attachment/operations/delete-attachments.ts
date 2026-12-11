// review status:unreviewed

import type { ActorContext } from '#/core/context';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { deleteProductsOp } from '#/modules/entities/operations/delete-products';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** Soft-deletes the attachments the caller may delete. */
export const deleteAttachmentsOp = (ctx: ActorContext, ids: string[], stx?: Pick<StxBase, 'mutationId' | 'sourceId'>) =>
  deleteProductsOp(ctx, { entityType: 'attachment', table: attachmentsTable, ids, stx });
