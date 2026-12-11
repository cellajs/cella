// review status:unreviewed

import { AsyncLocalStorage } from 'node:async_hooks';

/** A materialization's entity and the outside writes the relay merged into it. */
interface YjsMaterializeWindow {
  entityId: string;
  outsideWriteIds: readonly number[];
}

/** Set around a materializer; inside it, the `<type>.updated` handler takes a write of `entityId` as the relay's. */
export const yjsMaterializeWindow = new AsyncLocalStorage<YjsMaterializeWindow>();
