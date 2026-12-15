// review:reviewed by:flipvanhaaren (2026-12-14, 34a787bd)

import { createFileRoute } from '@tanstack/react-router';
import { AppLayout } from '~/modules/shell/app-layout';
import { appLayoutBeforeLoad, appLayoutLoader } from '~/modules/shell/route-logic';
import { withSuspenseSpinner } from '~/modules/shell/with-suspense';

/** Every page below needs a session: `appLayoutBeforeLoad` is the sign-in gate. */
export const Route = createFileRoute('/_app')({
  staticData: { boundary: 'app' },
  beforeLoad: appLayoutBeforeLoad,
  loader: ({ cause }) => appLayoutLoader(cause),
  component: withSuspenseSpinner(AppLayout),
});
