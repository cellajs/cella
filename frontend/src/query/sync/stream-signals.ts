import type { StreamSignal } from 'sdk';
import { onFrontendModuleRegister } from '~/lib/module';
import { syncStore } from '~/query/sync/sync-store';

/** `missed` is true when catchup found a version this client had not seen: there is no frame, only its type and organization. */
export type StreamSignalHandler = (frame: StreamSignal, context: { missed: boolean }) => void;

/** Handlers by signal type, filled through `onFrontendModuleRegister`, which replays modules registered earlier. */
const handlers = new Map<string, StreamSignalHandler[]>();

onFrontendModuleRegister((module) => {
  for (const [type, handler] of Object.entries(module.signals ?? {})) {
    if (!handler) continue;
    handlers.set(type, [...(handlers.get(type) ?? []), handler]);
  }
});

/** Runs the handlers of a signal's type. A type this release does not know is ignored. A tab older than the server keeps working. */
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
  if (!missed && !failed && frame.organizationId && frame.version !== undefined) {
    syncStore.getState().noteHeardSignal(frame.organizationId, frame.type, frame.version);
  }
}
