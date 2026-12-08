import type { StreamSignal } from 'sdk';
import { onFrontendModuleRegister } from '~/lib/module';
import { syncStore } from '~/query/realtime/sync-store';

/** `missed` is true when catchup found an unseen version: the signal holds only its type and organization. */
export type StreamSignalHandler = (signal: StreamSignal, context: { missed: boolean }) => void;

/** `onFrontendModuleRegister` also replays modules registered earlier. */
const handlers = new Map<string, StreamSignalHandler[]>();

onFrontendModuleRegister((module) => {
  for (const [type, handler] of Object.entries(module.signals ?? {})) {
    if (!handler) continue;
    handlers.set(type, [...(handlers.get(type) ?? []), handler]);
  }
});

/** Runs the handlers of a signal's type. A type this release does not know is ignored. A tab older than the server keeps working. */
export function handleStreamSignal(signal: StreamSignal, missed = false): void {
  const registered = handlers.get(signal.type) ?? [];
  if (registered.length === 0) console.debug('[StreamSignal] No handler for type', signal.type);
  let failed = false;
  for (const handler of registered) {
    try {
      handler(signal, { missed });
    } catch (error) {
      failed = true;
      console.error(`[StreamSignal] ${signal.type} handler failed:`, error);
    }
  }
  if (!missed && !failed && signal.organizationId && signal.version !== undefined) {
    syncStore.getState().noteHeardSignal(signal.organizationId, signal.type, signal.version);
  }
}
