// review:reviewed by:flipvanhaaren (2026-12-12, 3bbbb159)

import { createFileRoute } from '@tanstack/react-router';
import { SharePage } from '~/modules/share/route-components';
import { sharePageBeforeLoad, sharePageLoader } from '~/modules/share/route-logic';
import { appTitle } from '~/utils/app-title';

/** Outside `_public`, whose layout asks the server for a session: this page reads only what a shared row's link code opens. */
export const Route = createFileRoute('/share/$entityType')({
  staticData: { boundary: 'public', secretFragment: true },
  beforeLoad: ({ location }) => sharePageBeforeLoad(location.hash),
  loader: ({ params }) => sharePageLoader(params.entityType),
  head: () => ({
    meta: [{ title: appTitle() }, { name: 'referrer', content: 'no-referrer' }, { name: 'robots', content: 'noindex, nofollow' }],
  }),
  component: SharePage,
});
