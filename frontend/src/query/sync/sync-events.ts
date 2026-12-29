// review:unreviewed

import type { ProductEntityType } from 'shared';

/** Rows removed from this reader's view: deleted, moved out of reach, or under a deleted channel. */
export interface RemovedRows {
  productType: ProductEntityType;
  organizationId: string;
  /** Home channel id, or null if omitted by the frame. */
  channelId: string | null;
  ids: string[];
  /** True for soft deletes whose tombstone row is also delivered via range fetch. */
  softDeleted: boolean;
}

/** Rows delivered by a sequence-range fetch. */
export interface SyncedRows {
  productType: ProductEntityType;
  organizationId: string;
  rows: { id: string; [key: string]: unknown }[];
}

/** Product types whose rows changed outside individual range fetches or removal events. */
export interface MissedRows {
  productTypes: ProductEntityType[];
}

const rowsRemoved = createEmitter<RemovedRows>('RemovedRows');

type Handler<T> = (event: T) => void;

function createEmitter<T>(name: string) {
  const handlers = new Set<Handler<T>>();

  // Isolates throwing subscribers so one failing listener cannot halt sync processing.
  const emit = (event: T): void => {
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

  return { emit, subscribe };
}

const syncedRows = createEmitter<SyncedRows>('SyncedRows');
const rowsMissed = createEmitter<MissedRows>('MissedRows');

/** Subscribes to stream row removals for updating derived client state. */
export const onRowsRemoved = rowsRemoved.subscribe;
export const emitRowsRemoved = rowsRemoved.emit;

/** Subscribes to recount triggers when rows changed without specific range or removal events. */
export const onRowsMissed = rowsMissed.subscribe;
export const emitRowsMissed = rowsMissed.emit;

/** Subscribes to newly synced rows from sequence-range fetches. */
export const onSyncedRows = syncedRows.subscribe;
export const emitSyncedRows = syncedRows.emit;
