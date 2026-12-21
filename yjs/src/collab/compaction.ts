// review:unreviewed

import type { YjsDocRef } from 'shared';
import { type LogRow, yjsMaxOutsideWriteIds } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog, mergeState } from '#/modules/yjs/helpers/yjs-state';
import { docKey } from '../constants';
import { discardLogRows, findDocument, foldLog } from '../data/storage';
import { log } from '../lib/pino';
import { type MaterializeResult, postMaterialize, stateToBlocksJsonOrNull } from './materialize';

/** Maximum unique editor ids included in one materialize request. */
const maxEditors = 20;

function editorsNewestFirst(rows: readonly LogRow[]): string[] {
  const editors: string[] = [];
  for (let i = rows.length - 1; i >= 0 && editors.length < maxEditors; i--) {
    const userId = rows[i].userId;
    if (userId && !editors.includes(userId)) editors.push(userId);
  }
  return editors;
}

/** Outcome of compacting a document log; `retired` means deleted and `reseeded` means seed id changed. */
export type CompactionResult = 'empty' | 'retired' | 'reseeded' | MaterializeResult;

/** Optional session callbacks invoked during compaction. */
export interface CompactionObserver {
  /** Invoked with mergeable rows (oldest first) before folding. */
  read?: (rows: readonly LogRow[]) => void;
  /** Invoked with log row ids deleted via folding or discard. */
  removed?: (ids: number[]) => void;
  /** Invoked after materialization succeeds, even if the subsequent fold overlaps. */
  materialized?: () => void;
}

/** Materializes merged log rows to the entity, then folds them into the base; caller must hold the document lock. */
export async function compactDocument(doc: YjsDocRef, seedId: string | null, observer?: CompactionObserver): Promise<CompactionResult> {
  const document = await findDocument(doc);
  if (document === null) return seedId === null ? 'empty' : 'retired';
  if (seedId !== null && document.seedId !== seedId) return 'reseeded';
  if (document.rows.length === 0) return 'empty';

  const { state, merged: rows, unmergeable } = mergeLog(document.base, document.rows);
  if (unmergeable.length > 0) {
    for (const row of unmergeable) {
      log.error(`Compaction: discarding log row ${row.id} of ${docKey(doc)}, which does not merge`, {
        userId: row.userId,
        bytes: row.payload.length,
      });
    }
    const discarded = unmergeable.map((row) => row.id);
    await discardLogRows(doc, discarded);
    observer?.removed?.(discarded);
  }
  if (rows.length === 0 || !state) return 'empty';
  observer?.read?.(rows);
  const ids = rows.map((row) => row.id);

  const outsideWrites = rows.filter((row) => row.userId === null);
  const newestTyped = rows.findLast((row) => row.userId !== null);
  if (newestTyped) {
    if (outsideWrites.length > yjsMaxOutsideWriteIds) {
      // Fold excess outside writes in batches first; CRDT merges commute.
      log.error(`Compaction: ${outsideWrites.length} outside writes in one window of ${docKey(doc)}, folding them first`);
      const batch = outsideWrites.slice(0, yjsMaxOutsideWriteIds);
      const merged = mergeState(
        document.base,
        batch.map((row) => row.payload),
      );
      const batchIds = batch.map((row) => row.id);
      const foldResult = merged ? await foldLog(doc, merged, batchIds, document.seedId) : 'ok';
      if (foldResult !== 'ok') return foldResult === 'overlap' ? 'retry' : foldResult;
      observer?.removed?.(batchIds);
      return compactDocument(doc, document.seedId, observer);
    }
    const json = stateToBlocksJsonOrNull(state, doc);
    if (json === null) return 'retry';
    const outsideWriteIds = outsideWrites.map((row) => row.id);
    const result = await postMaterialize(doc, editorsNewestFirst(rows), json, outsideWriteIds, newestTyped.createdAt);
    if (result !== 'ok') return result;
    observer?.materialized?.();
  }

  const foldResult = await foldLog(doc, state, ids, document.seedId);
  if (foldResult === 'overlap') {
    log.warn(`Compaction: another compaction folded rows of ${docKey(doc)}, retrying`);
    return 'retry';
  }
  if (foldResult === 'retired' || foldResult === 'reseeded') return foldResult;
  observer?.removed?.(ids);
  return 'ok';
}
