// review:flipvanhaaren status:reviewed (2026-12-12, 8f173a53)

import { useEffect, useState } from 'react';

/** Hydration writes and the first layout settle within this time after mount. */
export const settledAfterMountMs = 200;

/** True once `active` has held for `ms`; false in the same render that `active` ends. */
export function useDelayedFlag(active: boolean, ms: number) {
  const [held, setHeld] = useState(false);
  // Reset during render, so the next activation waits the full delay again
  if (!active && held) setHeld(false);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setHeld(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);

  return active && held;
}
