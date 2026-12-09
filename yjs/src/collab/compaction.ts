import type { YjsDocRef } from 'shared';
import { type LogRow, yjsMaxOutsideWriteIds } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog, mergeState } from '#/modules/yjs/helpers/yjs-state';
import { docKey } from '../constants';
import { discardLogRows, findDocument, foldLog } from '../data/storage';
import { log } from '../lib/pino';
import { type MaterializeResult, postMaterialize, stateToBlocksJsonOrNull } from './materialize';

/** Most editors one materialize request names, which bounds its size. */
const maxEditors = 20;

function editorsNewestFirst(rows: readonly LogRow[]): string[] {
  const editors: string[] = [];
  for (let i = rows.length - 1; i >= 0 && editors.length < maxEditors; i--) {
    const userId = rows[i].userId;
    if (userId && !editors.includes(userId)) editors.push(userId);
  }
  return editors;
}

/** `retired`: the document row is gone; `reseeded`: the row is of a generation other than the session's. */
export type CompactionResult = 'empty' | 'retired' | 'reseeded' | MaterializeResult;

/** Callbacks through which a live session follows its compaction. */
export interface CompactionObserver {
  /** Called with the rows the merge holds, oldest first, before any of them folds. */
  read?(rows: readonly LogRow[]): void;
  /** Rows deleted from the log: folded into the base, or discarded because no merge accepts them. */
  removed?(ids: number[]): void;
  /** Called once the entity holds the window, even when the fold that follows overlaps and the result is `retry`. */
  written?(): void;
}

/**
 * Posts the merged document to the entity, then folds the log into the base; the caller holds the document lock.
 * Runs as the system in the document's own scope, whoever joined the session.
 * A window folds only once the entity holds it, and only its rows: the log keeps every mergeable edit the entity lacks.
 */
export async function compactDocument(scope: YjsDocRef, generation: string | null, observer?: CompactionObserver): Promise<CompactionResult> {
  const document = await findDocument(scope);
  if (document === null) return generation === null ? 'empty' : 'retired';
  if (generation !== null && document.generation !== generation) return 'reseeded';
  if (document.rows.length === 0) return 'empty';

  const { state, accepted: rows, rejected } = mergeLog(document.base, document.rows);
  if (rejected.length > 0) {
    for (const row of rejected) {
      log.error(`Compaction: discarding log row ${row.id} of ${docKey(scope)}, which does not merge`, {
        userId: row.userId,
        bytes: row.payload.length,
      });
    }
    const discarded = rejected.map((row) => row.id);
    await discardLogRows(scope, discarded);
    observer?.removed?.(discarded);
  }
  if (rows.length === 0 || !state) return 'empty';
  observer?.read?.(rows);
  const ids = rows.map((row) => row.id);

  const serverRows = rows.filter((row) => row.userId === null);
  if (serverRows.length < rows.length) {
    if (serverRows.length > yjsMaxOutsideWriteIds) {
      // Merges commute: the oldest outside writes may fold unsaved before the rest of the window is posted.
      log.error(`Compaction: ${serverRows.length} outside writes in one window of ${docKey(scope)}, folding them first`);
      const batch = serverRows.slice(0, yjsMaxOutsideWriteIds);
      const merged = mergeState(
        document.base,
        batch.map((row) => row.payload),
      );
      const batchIds = batch.map((row) => row.id);
      const folded = merged ? await foldLog(scope, merged, batchIds, document.generation) : 'ok';
      if (folded !== 'ok') return folded === 'overlap' ? 'retry' : folded;
      observer?.removed?.(batchIds);
      return compactDocument(scope, document.generation, observer);
    }
    const json = stateToBlocksJsonOrNull(state, scope);
    if (json === null) return 'retry';
    // The backend credits the newest of the window's editors who may still update the entity.
    const outsideWriteIds = serverRows.map((row) => row.id);
    const result = await postMaterialize(scope, editorsNewestFirst(rows), json, outsideWriteIds);
    if (result !== 'ok') return result;
    observer?.written?.();
  }

  const folded = await foldLog(scope, state, ids, document.generation);
  if (folded === 'overlap') {
    log.warn(`Compaction: another compaction folded rows of ${docKey(scope)}, retrying`);
    return 'retry';
  }
  if (folded === 'retired' || folded === 'reseeded') return folded;
  observer?.removed?.(ids);
  return 'ok';
}
