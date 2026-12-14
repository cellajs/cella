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
  /** The generation the update was made in. */
  generation: string;
  update: Uint8Array;
}

/**
 * Logs one update under the caller's id for a client that cannot reach the relay, and notifies the relays after commit.
 * @returns `appended`, or `empty` for an update that carries nothing; both mean the server holds the update.
 * @throws AppError 403 or 404 from `authorizeYjsEditor`.
 * @throws AppError 400 for an update Yjs cannot decode, or 413 for an update past the log's cap.
 * @throws AppError 409 `document_reseeded` when the document has another generation, named in `meta.generation`.
 * @throws AppError 409 `document_reseeded` with `meta.generation` null for no document: a pull seeds it.
 */
export async function pushYjsUpdateOp(
  ctx: UserContext & OrgContext,
  { entityType, entityId, generation, update }: PushYjsUpdateOpts,
): Promise<{ status: 'appended' | 'empty' }> {
  const doc = await authorizeYjsEditor(ctx, { entityType, entityId });
  const userId = ctx.var.user.id;
  const result = await tenantWrite(ctx, (txCtx) => appendYjsUpdate(txCtx, { doc, update, userId, generation }));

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
      throw new AppError(409, 'document_reseeded', 'info', { entityType, meta: { generation: null } });
    case 'reseeded':
      throw new AppError(409, 'document_reseeded', 'info', { entityType, meta: { generation: result.generation } });
    default:
      return unhandled(result);
  }
}
