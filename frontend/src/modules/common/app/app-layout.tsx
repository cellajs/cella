import { Outlet, useParams } from '@tanstack/react-router';
import { Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { appConfig } from 'shared';
import { memoryBoot } from '~/lib/memory-boot';
import { Alerter } from '~/modules/common/alerter/alerter';
import { DownAlert } from '~/modules/common/alerter/down-alert';
import { MemoryBootHeader } from '~/modules/common/app/memory-boot-header.app';
import { Dialoger } from '~/modules/common/dialoger/provider';
import { Dropdowner } from '~/modules/common/dropdowner/provider';
import { errorNoticeFallback } from '~/modules/common/error-notice';
import { Sheeter } from '~/modules/common/sheeter/provider';
import { Spotlighter } from '~/modules/common/spotlighter/provider';
import { ParkedNoticesOnBoot } from '~/modules/common/yjs/parked-notices-on-boot';
import { AppNav } from '~/modules/navigation/app-nav';
import { BackToStart, focusTargets, SkipLink } from '~/modules/navigation/focus-bridge';
import { OfflineExplainer } from '~/modules/navigation/offline-mark';
import { SeenTracker } from '~/modules/seen/seen-tracker';
import { SidebarWrapper } from '~/modules/ui/sidebar';
import { hasUserProfiles } from '~/modules/user/use-open-user-sheet';
import { UserSheetHandler } from '~/modules/user/user-sheet-handler';
import { useUserStore } from '~/modules/user/user-store';
import { BackgroundFill } from '~/query/sync/background-fill';
import { TabCoordinator } from '~/query/sync/tab-coordinator';
import { channelRouteConfig } from '~/routes-config.app';
import { lazyNamed } from '~/utils/lazy-named';
import { getSkipPageEnter } from '~/utils/nav-transition';

// Both render null until something opens them, so each loads with that interaction.
const AttachmentDialogHandler = lazyNamed(() => import('~/modules/attachment/dialog/attachment-dialog-handler'), 'AttachmentDialogHandler');
const Uploader = lazyNamed(() => import('~/modules/common/uploader/uploader'), 'Uploader');
// The debug menu's crash under each boundary of this layout, outside production.
const DebugCrash = __DEV_TOOLS__ ? lazyNamed(() => import('~/modules/common/devtools/debug-crash'), 'DebugCrash') : () => null;

/** Composite key for the route's deepest channel, undefined outside channels. Stable across tab changes. */
const usePageChannelKey = (): string | undefined => {
  const params = useParams({ strict: false }) as Record<string, string | undefined>;

  const parts = appConfig.channelEntityTypes
    .map((type) => params[channelRouteConfig[type]?.paramName ?? ''])
    .filter((value): value is string => !!value);

  return parts.length ? parts.join('/') : undefined;
};

function AppContent() {
  // The curtain masks the scroll-to-header travel of an entity navigation; a same-base forward nav (org to org) has none
  const channelKey = usePageChannelKey();
  const showCurtain = !!channelKey && !getSkipPageEnter();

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
        {showCurtain && (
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
  // A session that ends leaves the page blank until its load: every page below reads the user.
  const signedIn = useUserStore((state) => state.user !== null);
  if (!signedIn) return null;
  if (memoryBoot) return <MemoryBootLayout />;

  return (
    <div className="max-sm:not-in-[.floating-nav]:mb-[calc(4rem+env(safe-area-inset-bottom,0px))]">
      {/* Without a nav bar the menu sheet is the navigation, and its own bridges lead to the content */}
      {appConfig.navigation.navBar && <SkipLink />}
      <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
        <SidebarWrapper>
          <AppNav />
          <AppContent />
        </SidebarWrapper>
        <TabCoordinator />
        <ParkedNoticesOnBoot />
        <BackgroundFill />
        <SeenTracker />
        <Suspense fallback={null}>
          <Uploader />
        </Suspense>
        <Suspense fallback={null}>
          <DebugCrash site="layout" />
        </Suspense>
        <Dialoger />
        {hasUserProfiles() && <UserSheetHandler />}
        <Suspense fallback={null}>
          <AttachmentDialogHandler />
        </Suspense>
        <Sheeter />
        <Spotlighter />
        <DownAlert />
        <OfflineExplainer />
        <Dropdowner />
      </ErrorBoundary>
      {appConfig.navigation.navBar && <BackToStart />}
    </div>
  );
}

/**
 * The layout of a boot that keeps nothing: the navigation, the content and the overlays its pages open, under the app's
 * header. No stream, tab election, seen tracking or uploads.
 */
function MemoryBootLayout() {
  return (
    <div className="max-sm:not-in-[.floating-nav]:mb-[calc(4rem+env(safe-area-inset-bottom,0px))]">
      {/* Outside the boundary: what the header tells its page holds when the layout fails */}
      <MemoryBootHeader />
      <ErrorBoundary fallbackRender={errorNoticeFallback('root')}>
        <SidebarWrapper>
          <AppNav />
          <AppContent />
        </SidebarWrapper>
        <Dialoger />
        <Sheeter />
        <Dropdowner />
      </ErrorBoundary>
    </div>
  );
}
