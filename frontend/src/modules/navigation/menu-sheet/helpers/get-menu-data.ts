// review:unreviewed

import { hierarchy } from 'shared';
import { ApiError, isNetworkError } from '~/lib/api';
import { getChannelListQuery } from '~/lib/entity-modules';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { buildMenuFromCache, menuListParams } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import { getCurrentUser } from '~/modules/user/user-store';
import { queryClient } from '~/query/query-client';

/** Enough pages for any member's lists: a fetch stops at the last page, and a refetch keeps the pages it holds. */
const menuListPages = 50;

/** A boot with nothing cached still renders offline or on a server error; a later refetch fills in the missing lists. */
const coldRead = (read: Promise<unknown>) =>
  read.catch((error) => {
    if (!isNetworkError(error) && !(error instanceof ApiError && error.status >= 500)) throw error;
  });

/** Reads each query twice: the `'static'` read awaits only a cold entry, the second read refetches a stale entry. */
export async function getMenuData() {
  const userId = getCurrentUser().id;

  const membershipsOptions = myMembershipsQueryOptions();
  await coldRead(queryClient.query({ ...membershipsOptions, staleTime: 'static' }));
  void queryClient.query(membershipsOptions).catch(() => {});

  await Promise.all(
    hierarchy.channelTypes.map(async (entityType) => {
      const listQuery = getChannelListQuery(entityType);
      if (!listQuery) return;
      const options = { ...listQuery(menuListParams(userId)), pages: menuListPages };
      await coldRead(queryClient.infiniteQuery({ ...options, staleTime: 'static' }));
      void queryClient.infiniteQuery(options).catch(() => {});
    }),
  );

  return buildMenuFromCache(userId);
}
