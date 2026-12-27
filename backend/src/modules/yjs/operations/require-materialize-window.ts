// review:unreviewed

import type { ProductEntityType } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { findOutsideWrite } from '#/modules/yjs/yjs-queries';
import type { EntityModel } from '#/tables';

interface RequireMaterializeWindowOpts {
  entityType: ProductEntityType;
  /** The rows as the write left them. */
  rows: readonly Pick<EntityModel<ProductEntityType>, 'id' | 'organizationId'>[];
}

/** Rejects (409) a materialization missing an outside write, running under the entity row lock so earlier writes are visible and later ones wait. */
export async function requireMaterializeWindow(ctx: DbContext, { entityType, rows }: RequireMaterializeWindowOpts): Promise<void> {
  const window = yjsMaterializeWindow.getStore();
  if (!window) return;
  for (const { id, organizationId } of rows) {
    if (id !== window.entityId) continue;
    const missing = await findOutsideWrite(ctx, { doc: { entityType, entityId: id, organizationId }, exceptIds: window.outsideWriteIds });
    if (missing) {
      throw new AppError(409, 'field_conflict', 'info', {
        entityType,
        meta: { reason: 'The document holds an outside write the merge lacks', logId: missing.id },
      });
    }
  }
}
