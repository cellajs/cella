// review:flipvanhaaren status:reviewed (2026-12-12, a5683cbb)

import { useEffect, useState } from 'react';

interface UseDebounceOptions<T> {
  /** A value equal to this applies without delay. */
  immediateValue?: T;
}

export function useDebounce<T>(value: T, delay = 1000, { immediateValue }: UseDebounceOptions<T> = {}): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    if (immediateValue !== undefined && value === immediateValue) {
      setDebouncedValue(value);
      return;
    }
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay, immediateValue]);

  return debouncedValue;
}
