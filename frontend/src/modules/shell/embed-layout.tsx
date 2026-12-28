// review:unreviewed

import { Outlet } from '@tanstack/react-router';
import { ErrorBoundary } from 'react-error-boundary';
import { followContentHeight } from '~/lib/embedded-frame';
import { errorNoticeFallback } from '~/modules/common/error-notice';
import { OverlayHosts } from '~/modules/shell/overlay-hosts';
import { SignedInHandlers } from '~/modules/shell/signed-in-handlers';
import { useUserStore } from '~/modules/user/user-store';

/** Leaves out the app's navigation, account menu and user sheet: their links lead out of the LTI frame. */
export function EmbedLayout() {
  // Every page below reads the user: a session that ends leaves the page blank until the layout's next `beforeLoad`.
  const signedIn = useUserStore((state) => state.user !== null);
  if (!signedIn) return null;

  return (
    <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
      <main ref={followContentHeight} className="flex min-h-svh flex-col">
        <ErrorBoundary fallbackRender={errorNoticeFallback('app')}>
          <Outlet />
        </ErrorBoundary>
      </main>
      <SignedInHandlers />
      <OverlayHosts />
    </ErrorBoundary>
  );
}
