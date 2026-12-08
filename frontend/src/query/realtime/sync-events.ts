import type { ProductEntityType } from 'shared';

/** Rows that are gone for this reader: a delete or a move out of reach the stream announced, or the rows below a deleted channel. */
export interface RemovedRows {
  productType: ProductEntityType;
  organizationId: string;
  /** The rows' home channel; null when the frame names none. */
  channelId: string | null;
  ids: string[];
  /** A soft delete: each row stays in its table, and a range fetch delivers it as a synced row with `deletedAt`. */
  tombstones: boolean;
}

/** Rows a sequence-range fetch just delivered. */
export interface SyncedRows {
  productType: ProductEntityType;
  organizationId: string;
  rows: { id: string; [key: string]: unknown }[];
}

/** Product types whose rows changed with no synced range and no removal to name them: a range that missed a create, a reconnect, a deleted channel. */
export interface MissedRows {
  productTypes: ProductEntityType[];
}

type Handler<T> = (event: T) => void;

/** One kind of in-process event: `publish` reaches every handler that `subscribe` registered, and `name` labels a failing handler's log line. */
function createEmitter<T>(name: string) {
  const handlers = new Set<Handler<T>>();

  /** A throwing handler is logged and skipped, so one bad subscriber cannot break the sync flow. */
  const publish = (event: T): void => {
    for (const handler of handlers) {
      try {
        handler(event);
      } catch (error) {
        console.error(`[${name}] subscriber failed:`, error);
      }
    }
  };

  const subscribe = (handler: Handler<T>): (() => void) => {
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  };

  return { publish, subscribe };
}

const rowsRemoved = createEmitter<RemovedRows>('RemovedRows');
const syncedRows = createEmitter<SyncedRows>('SyncedRows');
const rowsMissed = createEmitter<MissedRows>('MissedRows');

/** Subscribe to removals as the stream announces them, to drop what a module keeps beside the cache. */
export const onRowsRemoved = rowsRemoved.subscribe;
export const publishRowsRemoved = rowsRemoved.publish;

/** Subscribe to recount what a module derives from synced rows, once rows changed that no event named. */
export const onRowsMissed = rowsMissed.subscribe;
export const publishRowsMissed = rowsMissed.publish;

/** Subscribe to fetched rows to derive state from them: the fetch prioritizer publishes the rows of each range it fetched, a muted scope's announced ranges when it is opened. */
export const onSyncedRows = syncedRows.subscribe;
export const publishSyncedRows = syncedRows.publish;
