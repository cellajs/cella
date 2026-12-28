// review:unreviewed

import type { RegisteredRouter, RouterState } from '@tanstack/react-router';
import { getRouter } from '~/routes/-router-instance';

/** The organization layout's context among `matches`, matched by shape: importing the layout route would create an import cycle that breaks Vite HMR. */
export function organizationContextOf(matches: RouterState<RegisteredRouter['routeTree']>['matches']) {
  for (const { context } of matches) {
    if (context && 'organizationId' in context) return context;
  }
  return undefined;
}

/** Null outside an org layout. */
export const getRouteOrganizationId = (): string | null => organizationContextOf(getRouter().state.matches)?.organizationId ?? null;
