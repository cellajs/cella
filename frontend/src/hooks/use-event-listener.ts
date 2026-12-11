// review status:unreviewed

import { useEffect, useEffectEvent } from 'react';

interface UseEventListenerOptions {
  enabled?: boolean;
  passive?: boolean;
  capture?: boolean;
}

export function useEventListener<K extends keyof WindowEventMap>(
  eventName: K,
  handler: (event: WindowEventMap[K]) => void,
  { enabled = true, passive, capture }: UseEventListenerOptions = {},
): void {
  const onEvent = useEffectEvent(handler);

  useEffect(() => {
    if (!enabled) return;

    window.addEventListener(eventName, onEvent, { passive, capture });
    return () => window.removeEventListener(eventName, onEvent, { capture });
  }, [eventName, enabled, passive, capture]);
}
