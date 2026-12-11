// review status:unreviewed

import type { ProductEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { LogNotice } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog } from '#/modules/yjs/helpers/yjs-state';
import { appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { findYjsDocument } from '#/modules/yjs/yjs-queries';
import type { EntityModel } from '#/tables';

interface RecordYjsOutsideWriteOpts {
  entityType: ProductEntityType;
  /** The rows as the write left them. */
  rows: readonly Pick<EntityModel<ProductEntityType>, 'id' | 'tenantId' | 'organizationId' | 'description'>[];
}

/**
 * Records a description written outside the relay as an update of its document with no sender; the generation stays.
 * Runs in the write's transaction after the entity UPDATE, whose row lock orders outside writes to one entity.
 * @throws AppError 400 for a description the document cannot hold or a change past the log's cap: the write rolls back.
 */
export async function recordYjsOutsideWrite(ctx: DbContext, { entityType, rows }: RecordYjsOutsideWriteOpts): Promise<void> {
  const notices: LogNotice[] = [];
  for (const row of rows) {
    const doc = { entityType, entityId: row.id, tenantId: row.tenantId, organizationId: row.organizationId };
    const document = await findYjsDocument(ctx, { doc });
    if (!document) continue;

    // BlockNote loads on the first outside write to a live document only.
    const { descriptionToUpdate } = await import('#/modules/yjs/helpers/description-update');
    let update: Uint8Array | null;
    try {
      update = descriptionToUpdate(mergeLog(document.base, document.rows).state, row.description);
    } catch (error) {
      throw new AppError(400, 'invalid_request', 'warn', {
        entityType,
        meta: { reason: 'The description does not fit the collaborative document' },
        originalError: error instanceof Error ? error : undefined,
      });
    }
    if (!update) continue;

    const result = await appendYjsUpdate(ctx, { doc, update, userId: null, generation: document.generation });
    if (result.status === 'appended') notices.push({ tenantId: doc.tenantId, entityType, entityId: doc.entityId, logIds: [result.id] });
    if (result.status === 'appended' || result.status === 'empty') continue;
    if (result.status === 'too-large') {
      throw new AppError(400, 'invalid_request', 'warn', {
        entityType,
        meta: { reason: 'The description change is too large for the collaborative document' },
      });
    }
    // A bug: the document row is held FOR SHARE since the read, and no reseed or retirement can come between.
    throw new Error(`Outside write to ${entityType}:${row.id} refused by the Yjs log: ${result.status}`);
  }
  await notifyYjsLog(ctx, { notices });
}
