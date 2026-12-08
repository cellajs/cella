import type { ProductEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { findServerYjsUpdate } from '#/modules/yjs/yjs-queries';
import type { EntityModel } from '#/tables';

interface AssertMaterializeWindowOpts {
  entityType: ProductEntityType;
  /** The rows the write left; only the window's entity is checked. */
  rows: readonly Pick<EntityModel<ProductEntityType>, 'id' | 'tenantId'>[];
}

/**
 * Refuses a materialization (409) whose merge lacks a server-origin row of its document: an outside write committed
 * after the relay read its window, and the merge would overwrite it. Runs in the materializer's transaction
 * (`ctx.var.db`) after its UPDATE, which holds the entity row: an outside write committed before is visible here, and
 * one in flight waits for this transaction and then writes over it. The relay retries a 409, with a window that holds
 * the row. A write outside materializeDescriptionOp runs in no window and is not checked.
 */
export async function requireMaterializeWindow(ctx: DbContext, { entityType, rows }: AssertMaterializeWindowOpts): Promise<void> {
  const window = yjsMaterializeWindow.getStore();
  if (!window) return;
  for (const { id, tenantId } of rows) {
    if (id !== window.entityId) continue;
    const missing = await findServerYjsUpdate(ctx, { doc: { entityType, entityId: id, tenantId }, exceptIds: window.serverRowIds });
    if (missing) {
      throw new AppError(409, 'field_conflict', 'info', {
        entityType,
        meta: { reason: 'The document holds an outside write the merge lacks', logId: missing.id },
      });
    }
  }
}
