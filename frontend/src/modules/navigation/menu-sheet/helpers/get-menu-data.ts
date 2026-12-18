// review:unreviewed

import { appConfig } from 'shared';
import { isNetworkError } from '~/lib/api';
import { getChannelListQuery } from '~/lib/entity-modules';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { buildMenuFromCache, menuListParams } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import { getCurrentUser } from '~/modules/user/user-store';
import { queryClient } from '~/query/query-client';

/** Enough pages for any member's lists: a fetch stops at the last page, and a refetch keeps the pages it holds. */
const menuListPages = 50;

/** An offline boot with nothing cached still renders; the reconnect refetch fills in the missing lists. */
const coldRead = (read: Promise<unknown>) =>
  read.catch((error) => {
    if (!isNetworkError(error)) throw error;
  });

/** Reads each query twice: the `'static'` read awaits only a cold entry, the second read refetches a stale entry. */
export async function getMenuData() {
  const userId = getCurrentUser().id;

  const membershipsOptions = myMembershipsQueryOptions();
  await coldRead(queryClient.query({ ...membershipsOptions, staleTime: 'static' }));
  void queryClient.query(membershipsOptions).catch(() => {});

  await Promise.all(
    appConfig.channelEntityTypes.map(async (entityType) => {
      const listQuery = getChannelListQuery(entityType);
      if (!listQuery) return;
      const options = { ...listQuery(menuListParams(userId)), pages: menuListPages };
      await coldRead(queryClient.infiniteQuery({ ...options, staleTime: 'static' }));
      void queryClient.infiniteQuery(options).catch(() => {});
    }),
  );

  return buildMenuFromCache(userId);
}
