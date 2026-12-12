// review:flipvanhaaren status:reviewed (2026-12-12, bb265ad0)

import { type ComponentProps, type ComponentType, createElement, type LazyExoticComponent, lazy } from 'react';

// biome-ignore lint/suspicious/noExplicitAny: the constraint only; each call keeps its component's own props.
export const lazyNamed = <TModule extends Record<TKey, ComponentType<any>>, TKey extends keyof TModule>(
  loader: () => Promise<TModule>,
  exportName: TKey,
): LazyExoticComponent<TModule[TKey]> => lazy(async () => ({ default: (await loader())[exportName] }));

/** @public Renders a loaded component directly: `lazy` suspends once even when preloaded, delaying content 300ms. */
// biome-ignore lint/suspicious/noExplicitAny: the constraint only; each call keeps its component's own props.
export const preloadableNamed = <TModule extends Record<TKey, ComponentType<any>>, TKey extends keyof TModule>(
  loader: () => Promise<TModule>,
  exportName: TKey,
) => {
  let loaded: TModule[TKey] | undefined;
  const preload = async () => {
    loaded ??= (await loader())[exportName];
    return loaded;
  };
  const Lazy = lazy(async () => ({ default: await preload() }));
  // biome-ignore lint/correctness/noComponentHookFactories: called once at module scope, as lazy() is, so the component keeps one identity
  const Preloadable = (props: ComponentProps<TModule[TKey]>) => createElement(loaded ?? Lazy, props);

  return Object.assign(Preloadable, { preload });
};
