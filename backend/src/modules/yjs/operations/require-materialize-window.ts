// review status:unreviewed

import type { ProductEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { findOutsideWrite } from '#/modules/yjs/yjs-queries';
import type { EntityModel } from '#/tables';

interface RequireMaterializeWindowOpts {
  entityType: ProductEntityType;
  /** The rows as the write left them. */
  rows: readonly Pick<EntityModel<ProductEntityType>, 'id' | 'tenantId'>[];
}

/**
 * Refuses (409) a materialization whose merge lacks an outside write; the relay retries with a window holding it.
 * Runs after the materializer's UPDATE takes the row lock: an earlier outside write is visible, and a later one waits.
 */
export async function requireMaterializeWindow(ctx: DbContext, { entityType, rows }: RequireMaterializeWindowOpts): Promise<void> {
  const window = yjsMaterializeWindow.getStore();
  if (!window) return;
  for (const { id, tenantId } of rows) {
    if (id !== window.entityId) continue;
    const missing = await findOutsideWrite(ctx, { doc: { entityType, entityId: id, tenantId }, exceptIds: window.outsideWriteIds });
    if (missing) {
      throw new AppError(409, 'field_conflict', 'info', {
        entityType,
        meta: { reason: 'The document holds an outside write the merge lacks', logId: missing.id },
      });
    }
  }
}
