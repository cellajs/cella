// review:unreviewed

import { redirect } from '@tanstack/react-router';
import { markNotificationsRead } from 'sdk';
import type { NotificationLinkSearch } from 'shared/notification-link';
import { getProductRoute } from '~/modules/entities/channel-route';
import { getMenuData } from '~/modules/navigation/menu-sheet/helpers/get-menu-data';
import { invalidateNotifications } from '~/modules/notification/query';
import { localUserStorageReady } from '~/query/local-user-storage';

/** Routes from the link alone: the notification may be gone. Marking it read never delays the redirect. */
export async function notificationLinkBeforeLoad(search: NotificationLinkSearch): Promise<never> {
  if (search.nid) {
    void markNotificationsRead({ body: { ids: [search.nid] } })
      .then(() => invalidateNotifications())
      .catch(() => undefined);
  }

  // `getProductRoute` needs the menu's lists cached: a restored cache holds them, a fresh device loads them here.
  await localUserStorageReady();
  await getMenuData();
  const route = getProductRoute(search);
  // `route.to` is a literal route template: the link's ids fill only its params.
  throw redirect({ to: route.to, params: route.params, search: route.search, ...(route.hash && { hash: route.hash }), replace: true }); // nosec
}
