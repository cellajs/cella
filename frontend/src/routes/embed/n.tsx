// review:flipvanhaaren status:reviewed (2026-12-14, 6137cd8e)

import { createFileRoute } from '@tanstack/react-router';
import { notificationLinkSearchSchema } from 'shared/notification-link';
import { embeddedLinkBeforeLoad } from '~/modules/common/embed/route-logic';

/** A finished LTI launch lands here and forwards to the channel's embedded page. */
export const Route = createFileRoute('/embed/n')({
  validateSearch: notificationLinkSearchSchema,
  beforeLoad: ({ search }) => embeddedLinkBeforeLoad(search),
  pendingMs: 0,
});
