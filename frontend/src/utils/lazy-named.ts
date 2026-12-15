// review:reviewed by:flipvanhaaren (2026-12-12, bb265ad0)

import { type ComponentProps, type ComponentType, createElement, lazy } from 'react';

/** A lazy export that renders directly once loaded: `lazy` suspends once even when preloaded, delaying content 300ms. */
// biome-ignore lint/suspicious/noExplicitAny: the constraint only; each call keeps its component's own props.
export const lazyNamed = <TModule extends Record<TKey, ComponentType<any>>, TKey extends keyof TModule>(
  loader: () => Promise<TModule>,
  exportName: TKey,
) => {
  let loaded: TModule[TKey] | undefined;
  const load = async () => (loaded ??= (await loader())[exportName]);
  const Lazy = lazy(async () => ({ default: await load() }));
  // biome-ignore lint/correctness/noComponentHookFactories: called once at module scope, as lazy() is, so the component keeps one identity
  const Component = (props: ComponentProps<TModule[TKey]>) => createElement(loaded ?? Lazy, props);
  /** Resolves once rendering would not suspend; a failed import resolves too and throws on render. */
  const preload = () =>
    load().then(
      () => {},
      () => {},
    );

  return Object.assign(Component, { preload });
};
