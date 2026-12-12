// review:flipvanhaaren status:reviewed (2026-12-12, c6b8f268)

import type { AnyRouteMatch, RegisteredRouter } from '@tanstack/react-router';

/** Why a route's `beforeLoad` or `loader` runs: the router's `cause`. */
export type RouteCause = AnyRouteMatch['cause'];

// Late-registered router for code outside React: importing the generated route tree here would be cyclic.
let instance: RegisteredRouter | null = null;

export const setRouter = (router: RegisteredRouter) => {
  instance = router;
};

/** Throws during route-module evaluation, which runs before the router exists. */
export const getRouter = (): RegisteredRouter => {
  if (!instance) throw new Error('getRouter() called before the router was created');
  return instance;
};

/** Calls `listener` as each route starts loading; before the router exists it subscribes to nothing. */
export const subscribeBeforeLoad = (listener: () => void): (() => void) => instance?.subscribe('onBeforeLoad', listener) ?? (() => {});
