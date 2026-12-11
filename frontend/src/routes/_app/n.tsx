// review status:unreviewed

import { createFileRoute } from '@tanstack/react-router';
import { notificationLinkSearchSchema } from 'shared/notification-link';
import { notificationLinkBeforeLoad } from '~/modules/notification/route-logic';

/** Deep link from an email or push notification; forwards to the subject's channel route. */
export const Route = createFileRoute('/_app/n')({
  validateSearch: notificationLinkSearchSchema,
  beforeLoad: ({ search }) => notificationLinkBeforeLoad(search),
  pendingMs: 0,
});
