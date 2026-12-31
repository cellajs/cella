// review:reviewed by:flipvanhaaren (2026-12-12, 17681bbb)

import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { type BoundaryType, boundaryOf } from '~/lib/boundary';
import { memoryBoot } from '~/lib/memory-boot';
import { trackPageViews } from '~/lib/monitoring';
import type { PlacementDescriptor, Slot } from '~/lib/placements';
import type { TabSheetState } from '~/modules/common/page/tab-sheet-state';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { uiStore } from '~/modules/common/ui-store';
import { navigationStore } from '~/modules/navigation/navigation-store';
import type { NavItemId } from '~/modules/navigation/types';
import { PagePending } from '~/modules/shell/page-pending';
import { queryClient } from '~/query/query-client';
import { streamManager } from '~/query/sync/stream-manager';
import { releaseTabLeadership } from '~/query/sync/tab-coordinator';
import { getIsForward, setHasNavigated, setIsForward } from '~/routes/-nav-transition';
import { RouteErrorComponent, RouteNotFoundComponent } from '~/routes/-route-utils';
import { setRouter } from '~/routes/-router-instance';
import { parseSearch, stringifySearch } from '~/routes/-search-serializer';
import { routeTree } from '~/routes/routeTree.gen';

export const router = createRouter({
  scrollRestoration: true,
  scrollRestorationBehavior: 'instant',
  defaultHashScrollIntoView: { block: 'start', behavior: 'instant' },
  routeTree,
  ...(memoryBoot && { history: createMemoryHistory({ initialEntries: [memoryBoot.path] }) }),
  // A hover starts no navigation work: reads start in loaders at navigation, and the service worker already holds the route chunks
  defaultPreload: false,
  // Search and loader selections keep their identity when a navigation changes nothing in them
  defaultStructuralSharing: true,
  // Every search value stays a string; each route's `validateSearch` coerces it
  parseSearch,
  stringifySearch,
  defaultErrorComponent: RouteErrorComponent,
  defaultNotFoundComponent: RouteNotFoundComponent,
  defaultPendingComponent: PagePending,
  defaultPendingMs: 1000,
  // A page draws its own frame: the pending spinner gives way the moment the load ends
  defaultPendingMinMs: 0,
});

setRouter(router);
trackPageViews(router);

router.history.subscribe(({ action }) => {
  setIsForward(action.type === 'PUSH' || action.type === 'REPLACE');
  // Skips REPLACE, which a page load's redirects and slug rewrites use
  if (action.type !== 'REPLACE') setHasNavigated();
});

router.subscribe('onBeforeLoad', ({ pathChanged, toLocation }) => {
  if (!pathChanged) return;

  if (uiStore.getState().focusView) uiStore.getState().setFocusView(false);

  // Matched by path only: `staticData` lives on the routes, and the load that follows validates the search.
  const [pendingRoutes] = router.getMatchedRoutes(toLocation.pathname);
  cleanupOnBoundaryChange(
    boundaryOf(router.state.matches.map((match) => match.staticData)),
    boundaryOf(pendingRoutes.map((route) => route.options.staticData)),
  );
});

function cleanupOnBoundaryChange(current?: BoundaryType, pending?: BoundaryType) {
  if (!current || !pending || current === pending) return;
  sheeter.getState().removeAll({ isCleanup: true });
  navigationStore.getState().setNavSheetOpen(null);
  if (pending === 'public') {
    // Release leadership so a follower tab is promoted and keeps the SSE alive.
    streamManager.disconnect();
    releaseTabLeadership();
  }
}

// An error is not kept across navigations: a route that mounts a failed query again reads again.
router.subscribe('onBeforeRouteMount', ({ fromLocation }) => {
  if (!fromLocation) return;
  queryClient.removeQueries({
    predicate: (query) =>
      query.state.status === 'error' && query.state.data === undefined && query.state.fetchStatus === 'idle' && query.getObserversCount() === 0,
  });
});

// The router skips its scroll to top when a hash is set, also when the page has no element for that hash.
router.subscribe('onRendered', ({ pathChanged, toLocation }) => {
  if (!pathChanged || !getIsForward() || !toLocation.hash || document.getElementById(toLocation.hash)) return;
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }

  interface HistoryState {
    /** An open tab sheet; `readTabSheet` narrows it. */
    tabSheet?: TabSheetState;
  }

  interface StaticDataRouteOption {
    /** The layout this route renders; an error notice below it reads the nearest declared `boundary`. */
    boundary?: BoundaryType;
    /** Where an error notice's home button leads, for this route and those below; defaults to `/`. */
    errorHome?: string;
    /** Nav buttons that replace the bottom bar on a phone; `right` stays empty where a page floats its main action. */
    floatingNavButtons?: { right?: NavItemId; left?: NavItemId };
    /** A navigation to this route leaves an open nav sheet open: the page waits behind the menu. */
    keepNavSheet?: true;
    /** The tab's list keeps its search in local state unless `useOwnsPage`: the More menu may hold it although its route validates search. */
    localSearchInSheet?: true;
    /** Order defaults to 0, lower first; ties keep route order. */
    navTab?: PlacementDescriptor;
    /** The URL fragment carries a shared row's link code: no third-party script runs while this route shows. */
    secretFragment?: true;
    /** Required on a tabbed layout route: its tab bar's slot in `appConfig.arrangements`. */
    tabsSlot?: Slot;
  }
}
