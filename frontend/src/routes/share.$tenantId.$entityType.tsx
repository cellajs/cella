import { createFileRoute } from '@tanstack/react-router';
import { SharePage } from '~/modules/share/route-components';
import { appTitle } from '~/utils/app-title';

/**
 * Where a share link sends a browser, `sharedRowUrl`. Outside `_public`, whose layout asks the server for a session:
 * this page reads only what its code opens. While it shows, no request names the page and no crawler indexes it.
 */
export const Route = createFileRoute('/share/$tenantId/$entityType')({
  staticData: { boundary: 'public', secretFragment: true },
  head: () => ({
    meta: [{ title: appTitle() }, { name: 'referrer', content: 'no-referrer' }, { name: 'robots', content: 'noindex, nofollow' }],
  }),
  component: SharePage,
});
