// review:unreviewed

import { Outlet, useParams } from '@tanstack/react-router';
import { Suspense, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { appConfig } from 'shared';
import { type MemoryBoot, memoryBoot } from '~/lib/memory-boot';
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
import { getSkipPageEnter } from '~/routes/-nav-transition';
import { lazyNamed } from '~/utils/lazy-named';

const DebugCrash = __DEV_TOOLS__ ? lazyNamed(() => import('~/modules/common/devtools/debug-crash'), 'DebugCrash') : () => null;

/** Composite key for the route's deepest channel, undefined outside channels. Stable across tab changes. */
const usePageChannelKey = (): string | undefined => {
  const params = useParams({ strict: false }) as Record<string, string | undefined>;

  const parts = [params.organizationSlug, params.slug].filter((value): value is string => !!value);

  return parts.length ? parts.join('/') : undefined;
};

function AppContent() {
  // The curtain masks the scroll-to-header travel of an entity navigation; a same-base forward nav skips it
  const channelKey = usePageChannelKey();
  // Read on a channel change only, right after the router has set the flag for this navigation
  const [curtain, setCurtain] = useState({ channelKey, show: !!channelKey && !getSkipPageEnter() });
  if (curtain.channelKey !== channelKey) setCurtain({ channelKey, show: !!channelKey && !getSkipPageEnter() });

  return (
    <ErrorBoundary fallbackRender={errorNoticeFallback('app')}>
      <div
        id="app-content"
        className="relative flex min-h-svh min-w-0 flex-1 flex-col max-sm:not-in-[.floating-nav]:min-h-[calc(100svh-4rem-env(safe-area-inset-bottom,0px))]"
      >
        <main id={focusTargets.content} tabIndex={-1} className="focus-view-scope flex flex-1 flex-col focus:outline-hidden">
          <Alerter mode="app" />
          <Outlet />
          <Suspense fallback={null}>
            <DebugCrash site="content" />
          </Suspense>
        </main>
        {curtain.show && (
          <div
            key={channelKey}
            className="animate-page-enter-curtain bg-background pointer-events-none absolute inset-0 z-90 motion-reduce:animate-none motion-reduce:opacity-0"
            aria-hidden
          />
        )}
      </div>
    </ErrorBoundary>
  );
}

export function AppLayout() {
  // Blank once the session ends, until the next page loads: every page below reads the user.
  const signedIn = useUserStore((state) => state.user !== null);
  if (!signedIn) return null;
  if (memoryBoot) return <MemoryBootLayout Header={memoryBoot.Header} />;

  return (
    <div className="max-sm:not-in-[.floating-nav]:mb-[calc(4rem+env(safe-area-inset-bottom,0px))]">
      {/* Without a nav bar the menu sheet is the navigation, and its own bridges lead to the content */}
      {appConfig.navigation.navBar && <SkipLink />}
      <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
        <SidebarWrapper>
          <AppNav />
          <AppContent />
        </SidebarWrapper>
        <SignedInHandlers />
        <Suspense fallback={null}>
          <DebugCrash site="layout" />
        </Suspense>
        {hasUserProfiles() && <UserSheetHandler />}
        <OfflineExplainer />
        <OverlayHosts />
      </ErrorBoundary>
      {appConfig.navigation.navBar && <BackToStart />}
    </div>
  );
}

/** The layout of a boot that keeps nothing: no stream, tab election, seen tracking or uploads. */
function MemoryBootLayout({ Header }: Pick<MemoryBoot, 'Header'>) {
  return (
    <div className="max-sm:not-in-[.floating-nav]:mb-[calc(4rem+env(safe-area-inset-bottom,0px))]">
      {/* Outside the boundary: the header still shows when the layout fails */}
      {Header && <Header />}
      <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
        <SidebarWrapper>
          <AppNav />
          <AppContent />
        </SidebarWrapper>
        <OverlayHosts />
      </ErrorBoundary>
    </div>
  );
}
