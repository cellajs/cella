// review status:unreviewed

import { type ParsedLocation, redirect } from '@tanstack/react-router';
import { ApiError } from '~/lib/api';
import { memoryBoot } from '~/lib/memory-boot';
import { requireSession } from '~/modules/auth/route-logic';
import { myMembershipsQueryOptions, readMe } from '~/modules/me/query';
import { getMenuData } from '~/modules/navigation/menu-sheet/helpers/get-menu-data';
import { unseenCountsQueryOptions } from '~/modules/seen/query';
import { userStore } from '~/modules/user/user-store';
import { localUserStorageReady } from '~/query/local-user-storage';
import { queryClient } from '~/query/query-client';
import { streamManager } from '~/query/sync/stream-manager';
import type { RouteCause } from '~/routes/-router-instance';

/** The sign-in gate of every page under the app layout, then the boot on entry. */
export async function appLayoutBeforeLoad({ location, cause }: { location: ParsedLocation; cause: RouteCause }): Promise<void> {
  if (location.pathname === '/' && !userStore.getState().user) {
    if (!userStore.getState().lastUser) throw redirect({ to: '/about', replace: true });
    // The cookie can still be valid while the store is empty after a backend-driven sign-in, so probe /me first.
    try {
      await readMe();
    } catch {
      throw redirect({ to: '/auth/authenticate', replace: true });
    }
  }
  await requireSession(location);
  if (cause === 'enter') await startSignedInApp();
}

export async function startSignedInApp(): Promise<void> {
  // Catchup needs the restored cache: it treats a list not restored yet as uncached and skips its gap for good.
  await localUserStorageReady();
  // Catchup builds its views from the cached memberships; the loader reports a failure.
  await queryClient.query({ ...myMembershipsQueryOptions(), staleTime: 'static' }).catch(() => {});
  if (memoryBoot) return;
  // Start stream early so catchup runs in parallel with route loaders
  streamManager.connect();
  // Only a 401 disconnects: `disconnect()` also drops the stream's reconnect handlers for good.
  readMe().catch((error) => {
    if (error instanceof ApiError && error.status === 401) streamManager.disconnect();
  });
}

export async function appLayoutLoader(cause: RouteCause): Promise<void> {
  if (cause !== 'enter') return;

  void queryClient.query(unseenCountsQueryOptions()).catch(() => {});
  await getMenuData();
}
