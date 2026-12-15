// review:reviewed by:flipvanhaaren (2026-12-12, 65da6cde)

import { useRouterState } from '@tanstack/react-router';
import { organizationContextOf } from '~/query/lists/org-tenant-ids';

/** Selects primitives: match context is rebuilt on every navigation, also on a search-only one. */
export const useOrganizationLayoutContext = (): { organizationId: string; tenantId: string } => {
  const organizationId = useRouterState({ select: (state) => organizationContextOf(state.matches)?.organizationId });
  const tenantId = useRouterState({ select: (state) => organizationContextOf(state.matches)?.tenantId });

  if (organizationId && tenantId) return { organizationId, tenantId };

  throw new Error('useOrganizationLayoutContext must be used within a route that provides organization context');
};
