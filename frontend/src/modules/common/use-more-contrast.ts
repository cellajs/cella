// review:reviewed by:flipvanhaaren (2026-12-12, ca2b6fc2)

import { useSyncExternalStore } from 'react';
import { uiStore, useUIStore } from '~/modules/common/ui-store';

const deviceQuery = '(prefers-contrast: more)';
const deviceAsks = () => globalThis.matchMedia(deviceQuery).matches;

/** Chosen under Preferences or asked for by the device, which also covers signed-out pages. */
export const prefersMoreContrast = () => uiStore.getState().contrast === 'more' || deviceAsks();

function subscribeToDevice(onChange: () => void) {
  const query = globalThis.matchMedia(deviceQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function useMoreContrast() {
  const chosen = useUIStore((state) => state.contrast === 'more');
  const asked = useSyncExternalStore(subscribeToDevice, deviceAsks);
  return chosen || asked;
}
