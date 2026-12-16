// review:unreviewed

import { RouterProvider } from '@tanstack/react-router';
import { isEmbedded } from '~/lib/embedded-context';
import { PullToRefresh } from '~/modules/shell/pull-to-refresh';
import { queryClient } from '~/query/query-client';
import { router } from '~/routes/router';

/** Pull-to-refresh stays off when embedded: an embedded page holds no token after a reload. */
export function AppRouter() {
  const handleRefresh = async () => {
    console.debug('[AppRouter] Refreshing router');
    await Promise.allSettled([queryClient.invalidateQueries(), router.invalidate()]);
  };

  return (
    <>
      {!isEmbedded && <PullToRefresh onRefresh={handleRefresh} />}
      <RouterProvider router={router} />
    </>
  );
}
