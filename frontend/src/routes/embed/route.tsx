// review:flipvanhaaren status:reviewed (2026-12-14, 60481a08)

import { createFileRoute } from '@tanstack/react-router';
import { EmbedLayout } from '~/modules/common/embed/embed-layout';
import { embedLayoutBeforeLoad } from '~/modules/common/embed/route-logic';
import { withSuspenseSpinner } from '~/modules/common/with-suspense';

/** Pages an LTI platform frames; `embedLayoutBeforeLoad` is their session gate and never redirects to sign-in. */
export const Route = createFileRoute('/embed')({
  staticData: { boundary: 'app' },
  beforeLoad: ({ cause }) => embedLayoutBeforeLoad(cause),
  component: withSuspenseSpinner(EmbedLayout),
});
