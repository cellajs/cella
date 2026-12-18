// review:unreviewed

import { markNotificationsRead } from 'sdk';
import type { NotificationLinkSearch } from 'shared/notification-link';
import { redirectToLocation } from '~/modules/entities/route-logic';
import { invalidateNotifications } from '~/modules/notification/query';

/** Routes from the link alone: the notification may be gone. Marking it read never delays the redirect. */
export async function notificationLinkBeforeLoad(search: NotificationLinkSearch): Promise<never> {
  if (search.nid) {
    void markNotificationsRead({ body: { ids: [search.nid] } })
      .then(() => invalidateNotifications())
      .catch(() => undefined);
  }
  return redirectToLocation(search);
}
