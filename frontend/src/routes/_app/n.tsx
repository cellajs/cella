// review:flipvanhaaren status:reviewed (2026-12-14, 6c45f566)

import { createFileRoute } from '@tanstack/react-router';
import { notificationLinkSearchSchema } from 'shared/notification-link';
import { notificationLinkBeforeLoad } from '~/modules/notification/route-logic';

/** Deep link from an email or push notification; forwards to the subject's channel route. */
export const Route = createFileRoute('/_app/n')({
  validateSearch: notificationLinkSearchSchema,
  beforeLoad: ({ search }) => notificationLinkBeforeLoad(search),
  pendingMs: 0,
});
