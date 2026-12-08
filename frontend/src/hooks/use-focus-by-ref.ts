import { useEffect, useRef } from 'react';
import { isTouchInteraction } from '~/utils/input-modality';

interface UseFocusByRefOptions {
  /** Focuses each time this turns true; when absent, focuses on mount. */
  trigger?: boolean;
  /** Delay in ms before focusing. */
  delay?: number;
}

export function useFocusByRef({ trigger, delay = 0 }: UseFocusByRefOptions = {}) {
  const focusRef = useRef<HTMLInputElement | null>(null);

  const setFocus = () => {
    if (focusRef.current && !isTouchInteraction()) focusRef.current.focus();
  };

  useEffect(() => {
    if (trigger === undefined) {
      setFocus();
    } else if (trigger) {
      if (delay) {
        const timer = setTimeout(setFocus, delay);
        return () => clearTimeout(timer);
      }
      setFocus();
    }
  }, [trigger, delay]);

  return { focusRef, setFocus };
}
