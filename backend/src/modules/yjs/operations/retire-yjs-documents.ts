// review status:unreviewed

import type { ProductEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { deleteYjsDocuments, deleteYjsUpdates } from '#/modules/yjs/yjs-queries';

interface RetireYjsDocumentsOpts {
  entityType: ProductEntityType;
  /** The deleted entities whose documents go. */
  entityIds: string[];
}

/**
 * Deletes the documents, base and log, in the entity delete's transaction, and tells the relays to end their collab sessions.
 * The document row goes first: an append holding it FOR KEY SHARE commits before the log delete, and a later one fails.
 */
export async function retireYjsDocuments(ctx: DbContext, { entityType, entityIds }: RetireYjsDocumentsOpts): Promise<void> {
  if (entityIds.length === 0) return;
  const retired = await deleteYjsDocuments(ctx, { entityType, entityIds });
  await deleteYjsUpdates(ctx, { entityType, entityIds });
  const notices = retired.map(({ entityId, tenantId }) => ({ tenantId, entityType, entityId, retired: true as const }));
  await notifyYjsLog(ctx, { notices });
}
