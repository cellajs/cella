import type { StreamChange } from 'sdk';
import { frontendSpanNames } from 'shared/telemetry/tracing';
import { withSpanSync } from '~/lib/tracing';
import { applyUnfetchableRemovalUnseen } from '~/modules/seen/unseen-sync';
import { userStore } from '~/modules/user/user-store';
import { getEntityQueryKeys, type SeqRange } from '~/query/basic/entity-query-registry';
import { sourceId } from '~/query/offline/hlc';
import * as cacheOps from '~/query/realtime/cache-ops';
import { enqueueRange, invalidateUndelivered } from '~/query/realtime/fetch-prioritizer';
import { invalidateEmbeddingHosts, propagateEmbeddings } from '~/query/realtime/propagation';
import { publishChangeEvent } from '~/query/realtime/sync-events';

/** A change carries no entity data: it ends in an invalidation or a seq-range fetch. */
export function handleStreamChange(change: StreamChange): void {
  const { productType, action, organizationId, overflow } = change;
  const subjectIds = overflow ? (overflow.subjectIds ?? []) : change.rows.map(({ subjectId }) => subjectId);

  const spanAttributes = { 'sync.entity_type': productType, 'sync.action': action, 'sync.row_count': subjectIds.length };

  withSpanSync(frontendSpanNames.messageProcess, spanAttributes, () => {
    // Published before any tier decision: derived state also reacts for a scope whose rows load only when opened.
    for (const subjectId of subjectIds) publishChangeEvent({ action, productType, organizationId, channelId: change.channelId, subjectId });

    if (overflow) handleOverflow(change, overflow);
    else handleProductChange(change);
  });
}

/** A removal without subject ids drops the type's details below the channel: readable ones refetch when opened. */
function handleOverflow(change: StreamChange, { afterSeq, untilSeq, subjectIds }: NonNullable<StreamChange['overflow']>): void {
  const { productType, organizationId } = change;
  invalidateEmbeddingHosts(productType, organizationId);
  const removal = change.action === 'delete' || change.action === 'moveOut';
  if (!removal && afterSeq !== null && untilSeq !== null) enqueueAnnouncedRange(change, { afterSeq, untilSeq });
  else if (removal && subjectIds) removeRows(change, subjectIds);
  else {
    invalidateUndelivered(productType, organizationId, [change.channelId], true);
    if (removal) cacheOps.removeEntityDetailsBelow(productType, change.channelId ?? organizationId);
  }
}

/** Rows this reader can no longer fetch: a delete leaves no tombstone, and a moved-out row leaves the cache. */
function removeRows(change: StreamChange, subjectIds: string[]): void {
  const { productType, action, organizationId, channelId } = change;
  const keys = getEntityQueryKeys(productType);
  for (const subjectId of subjectIds) {
    if (action === 'moveOut') cacheOps.removeEntity(productType, subjectId, organizationId);
    else cacheOps.invalidateEntityDetail(subjectId, keys, 'none');
  }
  applyUnfetchableRemovalUnseen(productType, subjectIds, channelId);
  if (action === 'delete') invalidateUndelivered(productType, organizationId, [channelId], false);
}

function enqueueAnnouncedRange(change: StreamChange, range: SeqRange): void {
  const { productType, organizationId, tenantId, channelId, path, spreadWindow, propagation } = change;
  enqueueRange({
    productType,
    organizationId,
    tenantId,
    channelId,
    path,
    ...range,
    hasCreates: change.action === 'create',
    spreadWindow,
    propagation,
  });
}

/** A soft delete keeps its row in the table, with the seq it was stamped at. */
const isTombstone = (action: StreamChange['action'], { seq }: StreamChange['rows'][number]) => action === 'delete' && seq !== null;

/**
 * The tab's own create, update or soft delete matches its source id and its user: readers see the source id.
 * A hard delete is no echo: its row names the last writer.
 */
function isOwnEcho(action: StreamChange['action'], row: StreamChange['rows'][number]): boolean {
  const { stx, actorId } = row;
  if ((action === 'delete' && !isTombstone(action, row)) || stx?.sourceId !== sourceId) return false;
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

  // A tombstone takes the lazy path too: the watermark advances once its flush settles, and unseen-sync counts it.
  const fetched = action === 'create' || action === 'update' ? rows : rows.filter((row) => isTombstone(action, row));
  const seqs = fetched.flatMap(({ seq }) => (seq === null ? [] : [seq]));
  if (seqs.length > 0) enqueueAnnouncedRange(change, { afterSeq: Math.min(...seqs) - 1, untilSeq: Math.max(...seqs) });

  const gone = rows.filter((row) => !fetched.includes(row));
  if (gone.length > 0) {
    removeRows(
      change,
      gone.map(({ subjectId }) => subjectId),
    );
    if (propagation) propagateEmbeddings(propagation);
  }

  console.debug(`[handleProductChange] ${productType}:${action} rows=${rows.length}`);
}
