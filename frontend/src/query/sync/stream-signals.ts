// review:unreviewed

import type { StreamSignal } from 'sdk';
import type { StreamSignalType } from 'shared/sync/stream-signal-types';
import { recordProcessedSignal } from '~/query/sync/sync-store';

/** `missed` is true when catchup found an unseen counter: the signal holds only its type and organization. */
export type StreamSignalHandler = (frame: StreamSignal, context: { missed: boolean }) => void;

const handlers = new Map<string, StreamSignalHandler[]>();

export function registerSignalHandlers(signals: Partial<Record<StreamSignalType, StreamSignalHandler>>): void {
  for (const [type, handler] of Object.entries(signals)) {
    if (!handler) continue;
    handlers.set(type, [...(handlers.get(type) ?? []), handler]);
  }
}

/** Runs the handlers of a signal's type. A type this release does not know is ignored. A browser tab older than the server keeps working. */
export function handleStreamSignal(frame: StreamSignal, missed = false): void {
  const registered = handlers.get(frame.type) ?? [];
  if (registered.length === 0) console.debug('[StreamSignals] No handler for type', frame.type);
  let failed = false;
  for (const handler of registered) {
    try {
      handler(frame, { missed });
    } catch (error) {
      failed = true;
      console.error(`[StreamSignals] ${frame.type} handler failed:`, error);
    }
  }
  if (!missed && !failed && frame.organizationId && frame.counter !== undefined) {
    recordProcessedSignal(frame.organizationId, frame.type, frame.counter);
  }
}
