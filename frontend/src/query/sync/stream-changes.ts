// review:unreviewed

import type { StreamChange } from 'sdk';
import { patchEmbeddingHostsOf } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';
import { enqueueRange, invalidateUndelivered } from '~/query/sync/fetch-prioritizer';
import { removeEntityDetailsBelow } from '~/query/sync/sync-cache';
import { dropRows } from '~/query/sync/sync-cursor';
import { emitRowsRemoved } from '~/query/sync/sync-events';

/** Routes a stream change frame to a seq-range fetch, a removal by id or lane invalidation; falls back to lane invalidation on error. */
export function handleStreamChange(change: StreamChange): void {
  try {
    handleProductChange(change);
  } catch (error) {
    console.error('[handleStreamChange] Failed, the lane is read again:', error);
    invalidateUndelivered(change.productType, change.organizationId, change.path, true);
  }
}

function handleProductChange(change: StreamChange): void {
  const { productType, action, organizationId, channelId, path, afterSeq, untilSeq, rows, jitterWindow } = change;
  const hasRange = afterSeq !== null && untilSeq !== null;

  // Created rows, updated rows and the tombstones of soft deletes.
  if (hasRange) enqueueRange({ productType, organizationId, path, afterSeq, untilSeq, hasCreates: action === 'create', jitterWindow });

  if (rows) {
    const goneIds = rows.filter(({ seq }) => seq === null).map(({ subjectId }) => subjectId);
    if (goneIds.length > 0) removeRows(change, goneIds);
    if (action === 'delete' && hasRange) {
      const ids = rows.filter(({ seq }) => seq !== null).map(({ subjectId }) => subjectId);
      emitRowsRemoved({ productType, organizationId, channelId, ids, softDeleted: true });
    }
  } else if (!hasRange) {
    invalidateUndelivered(productType, organizationId, path, true);
    if (action === 'delete' || action === 'moveOut') removeEntityDetailsBelow(productType, channelId ?? organizationId);
  }

  console.debug(`[handleProductChange] ${productType}:${action} rows=${rows?.length ?? 'unlisted'}`);
}

// Drops moved-out rows from caches; invalidates the queries of rows that left the table without a tombstone.
function removeRows({ productType, action, organizationId, channelId, path }: StreamChange, ids: string[]): void {
  patchEmbeddingHostsOf(productType, ids, 'remove');
  if (action === 'moveOut') dropRows({ productType, organizationId }, ids);
  else {
    const keys = getEntityQueryKeys(productType);
    for (const id of ids) void queryClient.invalidateQueries({ queryKey: keys.detail.byId(id), refetchType: 'none' });
    invalidateUndelivered(productType, organizationId, path, false);
  }
  emitRowsRemoved({ productType, organizationId, channelId, ids, softDeleted: false });
}
