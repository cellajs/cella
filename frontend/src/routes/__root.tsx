// review:reviewed by:flipvanhaaren (2026-12-14, 79be1134)

import { createRootRoute } from '@tanstack/react-router';
import { bareOrganizationPathBeforeLoad } from '~/modules/organization/route-logic';
import { RootPending } from '~/modules/shell/page-pending';
import { Root } from '~/modules/shell/root';
import { failedRouteHead } from '~/routes/-route-utils';

/** No sign-in gate here: a `_public` page that needs a session calls `requireSession` in its own `beforeLoad`. */
export const Route = createRootRoute({
  staticData: { boundary: 'root' },
  beforeLoad: ({ location }) => bareOrganizationPathBeforeLoad(location),
  head: failedRouteHead,
  pendingComponent: RootPending,
  component: Root,
});
