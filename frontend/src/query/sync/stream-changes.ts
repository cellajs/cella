// review:unreviewed

import type { StreamChange } from 'sdk';
import { userStore } from '~/modules/user/user-store';
import { invalidateEmbeddingHosts, patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, type SeqRange } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';
import { removeEntityDetailsBelow } from '~/query/sync/cache-ops';
import { enqueueRange, invalidateUndelivered } from '~/query/sync/fetch-prioritizer';
import { dropRows } from '~/query/sync/sync-cursor';
import { emitRowsRemoved } from '~/query/sync/sync-events';
import { sourceId } from '~/query/writes/stx';

/** A change carries no entity data: it ends in an invalidation or a seq-range fetch, and a failure in a new read of its lane. */
export function handleStreamChange(change: StreamChange): void {
  try {
    if (change.overflow) handleOverflow(change, change.overflow);
    else handleProductChange(change);
  } catch (error) {
    console.error('[handleStreamChange] Failed, the lane is read again:', error);
    invalidateUndelivered(change.productType, change.organizationId, change.path, true);
  }
}

/** A removal without subject ids drops the type's details below the channel: readable ones refetch when opened. */
function handleOverflow(change: StreamChange, { afterSeq, untilSeq, subjectIds }: NonNullable<StreamChange['overflow']>): void {
  const { productType, organizationId } = change;
  invalidateEmbeddingHosts(productType, organizationId);
  const removal = change.action === 'delete' || change.action === 'moveOut';
  if (!removal && afterSeq !== null && untilSeq !== null) enqueueAnnouncedRange(change, { afterSeq, untilSeq });
  else if (removal && subjectIds) removeRows(change, subjectIds);
  else {
    invalidateUndelivered(productType, organizationId, change.path, true);
    if (removal) removeEntityDetailsBelow(productType, change.channelId ?? organizationId);
  }
}

/** Rows this reader can no longer fetch: a delete leaves no tombstone, and a moved-out row leaves the cache. */
function removeRows(change: StreamChange, subjectIds: string[]): void {
  const { productType, action, organizationId, channelId } = change;
  if (action === 'moveOut') dropRows({ productType, organizationId }, subjectIds);
  else {
    const keys = getEntityQueryKeys(productType);
    for (const id of subjectIds) void queryClient.invalidateQueries({ queryKey: keys.detail.byId(id), refetchType: 'none' });
  }
  emitRowsRemoved({ productType, organizationId, channelId, ids: subjectIds, softDeleted: false });
  if (action === 'delete') invalidateUndelivered(productType, organizationId, change.path, false);
}

/** Hands an announced range to the fetch prioritizer, which fetches it on the tier of its rows. */
function enqueueAnnouncedRange(change: StreamChange, range: SeqRange): void {
  const { productType, organizationId, tenantId, path, jitterWindow, propagation } = change;
  enqueueRange({
    productType,
    organizationId,
    tenantId,
    path,
    ...range,
    hasCreates: change.action === 'create',
    jitterWindow,
    propagation,
  });
}

/** A soft delete keeps its row in the table, with the seq it was sequenced at. */
const isSoftDelete = (action: StreamChange['action'], { seq }: StreamChange['rows'][number]) => action === 'delete' && seq !== null;

/**
 * The browser tab's own create, update or soft delete matches its source id and its user: readers see the source id.
 * A hard delete is no echo: its row names the last writer.
 */
function isOwnEcho(action: StreamChange['action'], row: StreamChange['rows'][number]): boolean {
  const { stx, actorId } = row;
  if ((action === 'delete' && !isSoftDelete(action, row)) || stx?.sourceId !== sourceId) return false;
  const userId = userStore.getState().user?.id;
  return userId !== undefined && actorId === userId;
}

function handleProductChange(change: StreamChange): void {
  const { productType, action, propagation } = change;

  // An own echo fetches nothing: the write's answer brings the stored row.
  const rows = change.rows.filter((row) => {
    if (!isOwnEcho(action, row)) return true;
    console.debug('[handleProductChange] Echo: skipped data fetch:', row.stx?.mutationId);
    return false;
  });
  if (rows.length === 0) return;

  // A soft delete's tombstone is fetched too: a hard delete, an unpublish or a move-out leaves no row to fetch.
  const fetched = action === 'create' || action === 'update' ? rows : rows.filter((row) => isSoftDelete(action, row));
  const seqs = fetched.flatMap(({ seq }) => (seq === null ? [] : [seq]));
  if (seqs.length > 0) enqueueAnnouncedRange(change, { afterSeq: Math.min(...seqs) - 1, untilSeq: Math.max(...seqs) });
  if (action === 'delete' && fetched.length > 0) {
    const ids = fetched.map(({ subjectId }) => subjectId);
    emitRowsRemoved({ productType, organizationId: change.organizationId, channelId: change.channelId, ids, softDeleted: true });
  }

  const gone = rows.filter((row) => !fetched.includes(row));
  if (gone.length > 0) {
    removeRows(
      change,
      gone.map(({ subjectId }) => subjectId),
    );
    if (propagation) patchEmbeddingHosts(propagation);
  }

  console.debug(`[handleProductChange] ${productType}:${action} rows=${rows.length}`);
}
