import type { YjsDocScope } from 'shared';
import { type LogRow, yjsMaxServerRowIds } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog, mergeState } from '#/modules/yjs/helpers/yjs-state';
import { docKey } from '../constants';
import { discardLogRows, findDocument, foldLog } from '../data/storage';
import { log } from '../lib/pino';
import { type MaterializeResult, postMaterialize, stateToBlocksJsonOrNull } from './materialize';

/** Editors a materialize request names at most, so its size stays bounded however many sockets wrote. */
const maxEditors = 20;

/** The distinct senders of a window's rows, the most recent first; server-origin rows have none. */
function editorsNewestFirst(rows: readonly LogRow[]): string[] {
  const editors: string[] = [];
  for (let i = rows.length - 1; i >= 0 && editors.length < maxEditors; i--) {
    const userId = rows[i].userId;
    if (userId && !editors.includes(userId)) editors.push(userId);
  }
  return editors;
}

/**
 * `empty`: nothing was logged since the last compaction, so nothing was written. `retired`: the document row is gone.
 * `reseeded`: the row is of another generation than the session's. The other values are the materialize outcome.
 */
export type CompactionResult = 'empty' | 'retired' | 'reseeded' | MaterializeResult;

/** What a live session learns from its compaction: the window read, before any of it folds, and the rows that left the log. */
export interface CompactionObserver {
  /** The rows the merge holds, oldest first: the session relays the ones its sockets lack before they fold into the base. */
  read?(rows: readonly LogRow[]): void;
  /** Rows deleted from the log: folded into the base, or discarded because no merge accepts them. */
  removed?(ids: number[]): void;
  /** The backend took the window: the entity holds the document, also when the fold then overlaps another relay's and is a retry. */
  written?(): void;
}

/**
 * Writes the merged document to the entity through the backend, then folds the update log into the base state. Runs
 * as the system in the document's own scope, whoever joined the session; the caller holds the document lock. Base and
 * log are one read (`findDocument`), so a fold by another relay never splits them.
 *
 * - A window holding a client's row is posted, credited to its senders, newest first, and names the server-origin
 *   rows (outside writes, no sender) its merge holds as `serverRowIds`, none usually and at most yjsMaxServerRowIds.
 *   The backend refuses it with 409 when the log holds a server row the window lacks, an outside write committed
 *   during the POST: the stale merge would overwrite it. That is a retry, and the next window holds the row.
 * - A window of server rows alone is not posted: its merge is the last outside write, which the entity row already
 *   holds. It folds unsaved.
 *
 * Only a written window, or one with nothing to write, folds: the base is replaced and exactly the rows read are
 * deleted, so an update appended during the POST survives for the next round. Every other outcome leaves base and log
 * untouched: the base only ever holds written state and the log every edit the entity has not received. A finish and
 * the sweep rely on this to forget a document only after `ok`, `empty` or `gone` (the entity no longer exists). A fold
 * another compaction overlapped (a second relay during a rollout) is rolled back as a retry. Unparseable state is
 * never posted and counts as a retry. A row no merge accepts (logged before the relay refused undecodable updates,
 * or one that decodes but will not merge) is discarded first, with its sender logged: it carries no edit anyone can
 * apply, and kept it would fail every window. A document gone, or of another `generation` than the session's, was
 * retired or reseeded: nothing is touched.
 */
export async function compactDocument(scope: YjsDocScope, generation: string | null, observer?: CompactionObserver): Promise<CompactionResult> {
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
    if (serverRows.length > yjsMaxServerRowIds) {
      // More outside writes than one request may name. Merges commute, so the oldest of them fold alone, unsaved,
      // and the window is compacted again: the rows it posts then name what the log still holds.
      log.error(`Compaction: ${serverRows.length} outside writes in one window of ${docKey(scope)}, folding them first`);
      const batch = serverRows.slice(0, yjsMaxServerRowIds);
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
    const serverRowIds = serverRows.map((row) => row.id);
    const result = await postMaterialize(scope, editorsNewestFirst(rows), json, serverRowIds);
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
