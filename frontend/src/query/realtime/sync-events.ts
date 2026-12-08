import type { StreamChange } from 'sdk';
import type { ProductEntityType } from 'shared';

/** A change the stream announced, in the fields of its envelope; no row data yet. */
export interface AnnouncedChange {
  action: StreamChange['action'];
  productType: ProductEntityType;
  organizationId: string;
  channelId: string | null;
  subjectId: string;
}

/** Rows a sequence-range fetch just delivered. */
export interface SyncedRows {
  productType: ProductEntityType;
  organizationId: string;
  rows: { id: string; [key: string]: unknown }[];
}

type Handler<T> = (event: T) => void;

function createEmitter<T>(name: string) {
  const handlers = new Set<Handler<T>>();

  /** A throwing handler is logged and skipped: one bad subscriber cannot break the sync flow. */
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

const changeEvent = createEmitter<AnnouncedChange>('AnnouncedChange');
const syncedRows = createEmitter<SyncedRows>('SyncedRows');

/** Fires for each row a change frame names, before any tier decision, muted and hidden channels included. */
export const onChangeEvent = changeEvent.subscribe;
export const publishChangeEvent = changeEvent.publish;

/** Fires with the rows of each fetched range; a muted scope's announced ranges arrive when it is opened. */
export const onSyncedRows = syncedRows.subscribe;
export const publishSyncedRows = syncedRows.publish;
