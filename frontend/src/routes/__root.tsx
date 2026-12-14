// review:flipvanhaaren status:reviewed (2026-12-14, 79be1134)

import { createRootRouteWithContext } from '@tanstack/react-router';
import { Root } from '~/modules/common/root';

/** No sign-in gate here: a `_public` page that needs a session calls `requireSession` in its own `beforeLoad`. */
export const Route = createRootRouteWithContext()({
  staticData: { boundary: 'root' },
  component: Root,
});
