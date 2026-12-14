// review:reviewed by:flipvanhaaren (2026-12-12, ca2f9db2)

import { useSyncExternalStore } from 'react';
import { appConfig } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';

const breakpoints = appConfig.theme.screenSizes;

export type BreakpointKey = keyof typeof breakpoints;

const sortedBreakpoints = objectKeys(breakpoints).sort((a, b) => Number.parseInt(breakpoints[a], 10) - Number.parseInt(breakpoints[b], 10));

// Media queries track the CSS variants, which `innerWidth` can miss on mobile; jsdom has no matchMedia
const mediaQueries = new Map(
  sortedBreakpoints.map((breakpoint) => [breakpoint, window.matchMedia?.(`(min-width: ${breakpoints[breakpoint]})`) ?? null] as const),
);

function matchesBreakpoint(breakpoint: BreakpointKey) {
  const query = mediaQueries.get(breakpoint);
  if (query) return query.matches;
  return window.innerWidth >= Number.parseInt(breakpoints[breakpoint], 10);
}

function getMatchedBreakpoint() {
  let matched = sortedBreakpoints[0];

  for (const breakpoint of sortedBreakpoints) {
    if (matchesBreakpoint(breakpoint)) matched = breakpoint;
    else break;
  }
  return matched;
}

let currentBreakpoint = getMatchedBreakpoint();
const listeners = new Set<() => void>();

function updateGlobalBreakpoint() {
  const newBreakpoint = getMatchedBreakpoint();
  if (newBreakpoint !== currentBreakpoint) {
    currentBreakpoint = newBreakpoint;
    for (const listener of listeners) listener();
  }
}

for (const query of mediaQueries.values()) query?.addEventListener('change', updateGlobalBreakpoint);
if (!window.matchMedia) window.addEventListener('resize', updateGlobalBreakpoint);

function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

const getSnapshot = () => currentBreakpoint;

export const useCurrentBreakpoint = (enableReactivity = true): BreakpointKey =>
  useSyncExternalStore(enableReactivity ? subscribe : () => () => {}, getSnapshot);

const useBreakpointIndex = (enableReactivity = true) => sortedBreakpoints.indexOf(useCurrentBreakpoint(enableReactivity));

export const useBreakpointBelow = (breakpoint: BreakpointKey, enableReactivity = true) =>
  useBreakpointIndex(enableReactivity) < sortedBreakpoints.indexOf(breakpoint);

export const useBreakpointAbove = (breakpoint: BreakpointKey, enableReactivity = true) =>
  useBreakpointIndex(enableReactivity) >= sortedBreakpoints.indexOf(breakpoint);
