// review:reviewed by:flipvanhaaren (2026-12-12, a5683cbb)

import { useEffect, useState } from 'react';

interface UseDebounceOptions<T> {
  /** A value equal to this applies without delay. */
  immediateValue?: T;
}

export function useDebounce<T>(value: T, delayMs = 1000, { immediateValue }: UseDebounceOptions<T> = {}): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);
  const immediate = immediateValue !== undefined && value === immediateValue;
  // Set during render, so the immediate value shows in the same render
  if (immediate && debouncedValue !== value) setDebouncedValue(value);

  useEffect(() => {
    if (immediate) return;
    const timer = setTimeout(() => setDebouncedValue(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs, immediate]);

  return debouncedValue;
}
