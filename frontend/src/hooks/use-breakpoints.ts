// review:reviewed by:flipvanhaaren (2026-12-12, ca2f9db2)

import { useSyncExternalStore } from 'react';
import { appConfig } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';

const breakpoints = appConfig.theme.screenSizes;

export type BreakpointKey = keyof typeof breakpoints;

const sortedBreakpoints = objectKeys(breakpoints).sort((a, b) => Number.parseInt(breakpoints[a], 10) - Number.parseInt(breakpoints[b], 10));

// Media queries track the CSS variants, which `innerWidth` can miss on mobile
const mediaQueries = sortedBreakpoints.map((breakpoint) => [breakpoint, globalThis.matchMedia(`(min-width: ${breakpoints[breakpoint]})`)] as const);

let currentBreakpoint = getMatchedBreakpoint();

function getMatchedBreakpoint() {
  let matched = sortedBreakpoints[0];

  for (const [breakpoint, query] of mediaQueries) {
    if (query.matches) matched = breakpoint;
    else break;
  }
  return matched;
}

const listeners = new Set<() => void>();

for (const [, query] of mediaQueries) query.addEventListener('change', updateGlobalBreakpoint);

function updateGlobalBreakpoint() {
  const newBreakpoint = getMatchedBreakpoint();
  if (newBreakpoint !== currentBreakpoint) {
    currentBreakpoint = newBreakpoint;
    for (const listener of listeners) listener();
  }
}

const getSnapshot = () => currentBreakpoint;

export const useCurrentBreakpoint = (enableReactivity = true): BreakpointKey =>
  useSyncExternalStore(enableReactivity ? subscribe : () => () => {}, getSnapshot);

function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

const useBreakpointIndex = (enableReactivity = true) => sortedBreakpoints.indexOf(useCurrentBreakpoint(enableReactivity));

/** Whether `breakpoint` lies from `min` up to `max`, both included. */
export function isBreakpointWithin(breakpoint: BreakpointKey, min?: BreakpointKey, max?: BreakpointKey) {
  const index = sortedBreakpoints.indexOf(breakpoint);
  return (!min || index >= sortedBreakpoints.indexOf(min)) && (!max || index <= sortedBreakpoints.indexOf(max));
}

export const useBreakpointBelow = (breakpoint: BreakpointKey, enableReactivity = true) =>
  useBreakpointIndex(enableReactivity) < sortedBreakpoints.indexOf(breakpoint);

export const useBreakpointAbove = (breakpoint: BreakpointKey, enableReactivity = true) =>
  useBreakpointIndex(enableReactivity) >= sortedBreakpoints.indexOf(breakpoint);
