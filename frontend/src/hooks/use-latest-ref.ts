// review:reviewed by:flipvanhaaren (2026-12-12, 847f789f)

import { useCallback, useLayoutEffect, useRef } from 'react';

/** Holds a value read outside render and effects (a library callback, a timer, a memoized child); one read only inside an effect is `useEffectEvent`. */
export function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

// biome-ignore lint/suspicious/noExplicitAny: generic function type for useLatestCallback
type AnyFunction = (...args: any[]) => any;

/** Stable identity that calls the latest `fn`; a nullish `fn` comes back unchanged. */
export function useLatestCallback<T extends AnyFunction | undefined | null>(fn: T): T {
  const ref = useRef(fn);

  useLayoutEffect(() => {
    ref.current = fn;
  });

  const stableCallback = useCallback((...args: Parameters<NonNullable<T>>) => ref.current?.(...args), []);

  return (fn ? stableCallback : fn) as T;
}
