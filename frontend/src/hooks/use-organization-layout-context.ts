// review:reviewed by:flipvanhaaren (2026-12-12, 65da6cde)

import { type RegisteredRouter, type RouterState, useRouterState } from '@tanstack/react-router';

// Matched by context shape: importing the layout route would create an import cycle that breaks Vite HMR
const findOrganizationContext = (matches: RouterState<RegisteredRouter['routeTree']>['matches']) => {
  for (const { context } of matches) {
    if (context && 'organizationId' in context) return context;
  }
  return undefined;
};

/** Selects primitives: match context is rebuilt on every navigation, also on a search-only one. */
export const useOrganizationLayoutContext = (): { organizationId: string; tenantId: string } => {
  const organizationId = useRouterState({ select: (state) => findOrganizationContext(state.matches)?.organizationId });
  const tenantId = useRouterState({ select: (state) => findOrganizationContext(state.matches)?.tenantId });

  if (organizationId && tenantId) return { organizationId, tenantId };

  throw new Error('useOrganizationLayoutContext must be used within a route that provides organization context');
};
