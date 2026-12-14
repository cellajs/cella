// review:reviewed by:flipvanhaaren (2026-12-12, 8d65c41e)

import { type ComponentType, type LazyExoticComponent, useEffect } from 'react';

/**
 * Resolves once rendering would not suspend; a failed import resolves too and throws on render.
 * @public
 */
// biome-ignore lint/suspicious/noExplicitAny: Any component can be preloaded
export async function preloadLazyComponent(lazyComponent: LazyExoticComponent<ComponentType<any>>): Promise<void> {
  // `_init` throws the pending import and marks the component resolved before later listeners on that import run
  if (!('_payload' in lazyComponent && '_init' in lazyComponent)) return;
  const lazy = lazyComponent as { _init: (payload: unknown) => void; _payload: unknown };
  try {
    lazy._init(lazy._payload);
  } catch (pending) {
    await Promise.resolve(pending).catch(() => {});
  }
}

// biome-ignore lint/suspicious/noExplicitAny: Any component can be preloaded
export function usePreloadLazyComponents(components: LazyExoticComponent<ComponentType<any>>[]) {
  useEffect(() => {
    for (const lazyComponent of components) void preloadLazyComponent(lazyComponent);
  }, [components]);
}
