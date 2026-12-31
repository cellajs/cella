// review:unreviewed

import { markNotificationsRead } from 'sdk';
import type { ProductLocation } from 'shared/notification-link';
import { redirectToLocation } from '~/modules/entities/route-logic';
import { invalidateNotifications } from '~/modules/notification/query';

interface NotificationLinkBeforeLoadArgs {
  search: ProductLocation;
  preload: boolean;
}

/**
 * Routes from the link alone: the notification may be gone. Marking its thread read never delays the redirect.
 * The page it opens marks too, but shows no thread for a deleted subject or a product without a `deepLinkParam`.
 */
export async function notificationLinkBeforeLoad({ search, preload }: NotificationLinkBeforeLoadArgs): Promise<never> {
  const { threadId } = search;
  if (threadId && !preload) {
    void markNotificationsRead({ body: { threadId } })
      .then(() => invalidateNotifications())
      .catch(() => undefined);
  }
  return redirectToLocation(search);
}
