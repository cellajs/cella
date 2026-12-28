// review:unreviewed

import type { ActorContext } from '#/core/context';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { deleteProductsOp } from '#/modules/entities/operations/delete-products';

/** Soft-deletes the attachments the caller may delete. */
export const batchDeleteAttachmentsOp = (ctx: ActorContext, ids: string[]) =>
  deleteProductsOp(ctx, { entityType: 'attachment', table: attachmentsTable, ids });
