// review status:unreviewed

import { Outlet } from '@tanstack/react-router';
import { Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { DownAlert } from '~/modules/common/alerter/down-alert';
import { Dialoger } from '~/modules/common/dialoger/provider';
import { Dropdowner } from '~/modules/common/dropdowner/provider';
import { errorNoticeFallback } from '~/modules/common/error-notice';
import { Sheeter } from '~/modules/common/sheeter/provider';
import { ParkedNoticesOnBoot } from '~/modules/common/yjs/parked-notices-on-boot';
import { SeenTracker } from '~/modules/seen/seen-tracker';
import { useUserStore } from '~/modules/user/user-store';
import { BackgroundFill } from '~/query/sync/background-fill';
import { TabCoordinator } from '~/query/sync/tab-coordinator';
import { lazyNamed } from '~/utils/lazy-named';

// Both render null until opened: lazy loading defers each to the interaction that opens it.
const AttachmentDialogHandler = lazyNamed(() => import('~/modules/attachment/dialog/attachment-dialog-handler'), 'AttachmentDialogHandler');
const Uploader = lazyNamed(() => import('~/modules/common/uploader/uploader'), 'Uploader');

/** Leaves out the app's navigation, account menu and user sheet: their links lead out of the LTI frame. */
export function EmbedLayout() {
  // Every page below reads the user: a session that ends leaves the page blank until the layout's next `beforeLoad`.
  const signedIn = useUserStore((state) => state.user !== null);
  if (!signedIn) return null;

  return (
    <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
      <main className="flex min-h-svh flex-col">
        <ErrorBoundary fallbackRender={errorNoticeFallback('app')}>
          <Outlet />
        </ErrorBoundary>
      </main>
      <TabCoordinator />
      <ParkedNoticesOnBoot />
      <BackgroundFill />
      <SeenTracker />
      <Suspense fallback={null}>
        <Uploader />
      </Suspense>
      <Dialoger />
      <Suspense fallback={null}>
        <AttachmentDialogHandler />
      </Suspense>
      <Sheeter />
      <DownAlert />
      <Dropdowner />
    </ErrorBoundary>
  );
}
