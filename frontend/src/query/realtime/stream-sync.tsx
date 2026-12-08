import { useEffect } from 'react';
import { useStore } from 'zustand';
import { runBackgroundFill } from '~/query/realtime/background-fill';
import { streamManager } from '~/query/realtime/stream-manager';

const debugLabel = 'StreamSync';

/** Seeds offline caches once the stream is live; the stream connects in the app route's `beforeLoad`. */
export function StreamSync() {
  const streamState = useStore(streamManager.store, (state) => state.state);

  useEffect(() => {
    if (streamState === 'live') console.debug(`[${debugLabel}] Connected and live`);
    if (streamState === 'error') console.debug(`[${debugLabel}] Connection error, will retry...`);
  }, [streamState]);

  useEffect(() => {
    if (streamState !== 'live') return;
    const controller = new AbortController();
    runBackgroundFill(controller.signal).catch((error) => {
      if (!controller.signal.aborted) console.debug(`[${debugLabel}] Background fill error:`, error);
    });
    return () => controller.abort();
  }, [streamState]);

  return null;
}
