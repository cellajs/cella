// review:unreviewed

import type { ProductEntityType } from 'shared';
import { unhandled } from 'shared/utils/unhandled';
import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantWrite } from '#/db/tenant-transaction';
import { appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { authorizeYjsEditor } from '#/modules/yjs/operations/authorize-yjs-editor';
import { notifyYjsLogAfterCommit } from '#/modules/yjs/operations/notify-yjs-log-after-commit';

interface PushYjsUpdateOpts {
  entityType: ProductEntityType;
  entityId: string;
  /** The seed id the update was made under. */
  seedId: string;
  update: Uint8Array;
}

/**
 * Logs one update over HTTP for clients unable to reach the relay and notifies relays after commit.
 * @returns `appended` or `empty` (both indicate the server holds the update).
 * @throws AppError 400/413 on invalid or oversized update; 409 `document_reseeded` with `meta.seedId` (or null when unseeded).
 */
export async function pushYjsUpdateOp(
  ctx: UserContext & OrgContext,
  { entityType, entityId, seedId, update }: PushYjsUpdateOpts,
): Promise<{ status: 'appended' | 'empty' }> {
  const doc = await authorizeYjsEditor(ctx, { entityType, entityId });
  const userId = ctx.var.user.id;
  const result = await tenantWrite(ctx, (txCtx) => appendYjsUpdate(txCtx, { doc, update, userId, seedId }));

  switch (result.status) {
    case 'appended':
      await notifyYjsLogAfterCommit({ tenantId: doc.tenantId, entityType, entityId: doc.entityId, logIds: [result.id] });
      return { status: 'appended' };
    case 'empty':
      return { status: 'empty' };
    case 'malformed':
      throw new AppError(400, 'invalid_request', 'warn', { entityType, meta: { reason: 'The update does not decode' } });
    case 'too-large':
      throw new AppError(413, 'body_too_large', 'warn', { entityType });
    case 'no-document':
      throw new AppError(409, 'document_reseeded', 'info', { entityType, meta: { seedId: null } });
    case 'reseeded':
      throw new AppError(409, 'document_reseeded', 'info', { entityType, meta: { seedId: result.seedId } });
    default:
      return unhandled(result);
  }
}
