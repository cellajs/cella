// review:flipvanhaaren status:reviewed (2026-12-12, 774c2e3d)

import { useEffect, useRef } from 'react';
import { isTouchInteraction } from '~/utils/input-modality';

/** Focuses the input on mount, except after a touch. */
export function useFocusByRef() {
  const focusRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusRef.current && !isTouchInteraction()) focusRef.current.focus();
  }, []);

  return { focusRef };
}
