// review:flipvanhaaren status:reviewed (2026-12-12, 3bbbb159)

import { createFileRoute } from '@tanstack/react-router';
import { SharePage } from '~/modules/share/route-components';
import { appTitle } from '~/utils/app-title';

/** Outside `_public`, whose layout asks the server for a session: this page reads only what its share code opens. */
export const Route = createFileRoute('/share/$tenantId/$entityType')({
  staticData: { boundary: 'public', secretFragment: true },
  head: () => ({
    meta: [{ title: appTitle() }, { name: 'referrer', content: 'no-referrer' }, { name: 'robots', content: 'noindex, nofollow' }],
  }),
  component: SharePage,
});
