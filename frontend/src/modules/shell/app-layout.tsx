// review:unreviewed

import { Outlet } from '@tanstack/react-router';
import { type ReactNode, Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { appConfig } from 'shared';
import { memoryBoot } from '~/lib/memory-boot';
import { Alerter } from '~/modules/common/alerter/alerter';
import { errorNoticeFallback } from '~/modules/common/error-notice';
import { AppNav } from '~/modules/navigation/app-nav';
import { BackToStart, focusTargets, SkipLink } from '~/modules/navigation/focus-bridge';
import { OfflineExplainer } from '~/modules/navigation/offline-status';
import { OverlayHosts } from '~/modules/shell/overlay-hosts';
import { SignedInHandlers } from '~/modules/shell/signed-in-handlers';
import { SidebarWrapper } from '~/modules/ui/sidebar';
import { hasUserProfiles } from '~/modules/user/use-open-user-sheet';
import { UserSheetHandler } from '~/modules/user/user-sheet-handler';
import { useUserStore } from '~/modules/user/user-store';
import { lazyNamed } from '~/utils/lazy-named';

const DebugCrash = __DEV_TOOLS__ ? lazyNamed(() => import('~/modules/common/devtools/debug-crash'), 'DebugCrash') : () => null;

/** `children` stand in for the page while the first load is pending. */
export function AppLayout({ children }: { children?: ReactNode }) {
  // Blank once the session ends, until the next page loads: every page below reads the user.
  const signedIn = useUserStore((state) => state.user !== null);
  if (!signedIn) return null;

  return (
    <div className="max-sm:not-in-[.floating-nav]:mb-[calc(4rem+var(--bottom-inset))]">
      {/* Without a nav bar the menu sheet is the navigation, and its own bridges lead to the content */}
      {appConfig.navigation.navBar && <SkipLink />}
      {/* Outside the boundary: the header still shows when the layout fails */}
      {memoryBoot?.Header && <memoryBoot.Header />}
      <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
        <SidebarWrapper>
          <AppNav />
          <AppContent>{children ?? <Outlet />}</AppContent>
        </SidebarWrapper>
        {/* A boot that keeps nothing has no stream, tab election, seen tracking, uploads or offline changes */}
        {!memoryBoot && (
          <>
            <SignedInHandlers />
            <OfflineExplainer />
          </>
        )}
        <Suspense fallback={null}>
          <DebugCrash site="layout" />
        </Suspense>
        {hasUserProfiles() && <UserSheetHandler />}
        <OverlayHosts />
      </ErrorBoundary>
      {appConfig.navigation.navBar && <BackToStart />}
    </div>
  );
}

function AppContent({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary fallbackRender={errorNoticeFallback('app')}>
      <div
        id="app-content"
        className="relative flex min-h-svh min-w-0 flex-1 flex-col max-sm:not-in-[.floating-nav]:min-h-[calc(100svh-4rem-var(--bottom-inset))]"
      >
        <main id={focusTargets.content} tabIndex={-1} className="focus-view-scope flex flex-1 flex-col focus:outline-hidden">
          <Alerter slot="app.alerts" />
          {children}
          <Suspense fallback={null}>
            <DebugCrash site="content" />
          </Suspense>
        </main>
      </div>
    </ErrorBoundary>
  );
}
