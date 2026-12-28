// review:unreviewed

import type { StreamSignal } from 'sdk';
import type { StreamSignalType } from 'shared/sync/stream-signal-types';

/** `missed` is true when catchup finds a durable signal counter changed (frame contains only type and org), also for a signal handled live. */
export type StreamSignalHandler = (frame: StreamSignal, context: { missed: boolean }) => void;

const handlers = new Map<string, StreamSignalHandler[]>();

export function registerSignalHandlers(signals: Partial<Record<StreamSignalType, StreamSignalHandler>>): void {
  for (const [type, handler] of Object.entries(signals)) {
    if (!handler) continue;
    handlers.set(type, [...(handlers.get(type) ?? []), handler]);
  }
}

/** Dispatches a stream signal to registered handlers; unknown types are ignored for forward compatibility. */
export function handleStreamSignal(frame: StreamSignal, missed = false): void {
  const registered = handlers.get(frame.type) ?? [];
  if (registered.length === 0) console.debug('[StreamSignals] No handler for type', frame.type);
  for (const handler of registered) {
    try {
      handler(frame, { missed });
    } catch (error) {
      console.error(`[StreamSignals] ${frame.type} handler failed:`, error);
    }
  }
}
