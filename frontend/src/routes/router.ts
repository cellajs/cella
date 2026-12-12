// review:flipvanhaaren status:reviewed (2026-12-12, 17681bbb)

import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { type BoundaryType, boundaryOf } from '~/lib/boundary';
import { memoryBoot } from '~/lib/memory-boot';
import { trackPageViews } from '~/lib/monitoring';
import type { PlacementDescriptor, Slot } from '~/lib/placements';
import { sheeter } from '~/modules/common/sheeter/use-sheeter';
import { PageSpinner } from '~/modules/common/spinner';
import { navigationStore } from '~/modules/navigation/navigation-store';
import type { NavItemId } from '~/modules/navigation/types';
import { uiStore } from '~/modules/ui/ui-store';
import { streamManager } from '~/query/sync/stream-manager';
import { releaseTabLeadership } from '~/query/sync/tab-coordinator';
import { RouteErrorComponent, RouteNotFoundComponent } from '~/routes/-route-utils';
import { setRouter } from '~/routes/-router-instance';
import { parseSearch, stringifySearch } from '~/routes/-search-serializer';
import { routeTree } from '~/routes/routeTree.gen';
import { setHasNavigated, setSkipPageEnter } from '~/utils/nav-transition';

export const router = createRouter({
  scrollRestoration: true,
  scrollRestorationBehavior: 'instant',
  defaultHashScrollIntoView: { block: 'start', behavior: 'instant' },
  routeTree,
  ...(memoryBoot && { history: createMemoryHistory({ initialEntries: [memoryBoot.path] }) }),
  defaultPreload: false,
  context: {},
  // Every search value stays a string; each route's `validateSearch` coerces it
  parseSearch,
  stringifySearch,
  defaultErrorComponent: RouteErrorComponent,
  defaultNotFoundComponent: RouteNotFoundComponent,
  defaultPendingComponent: PageSpinner,
  defaultPendingMs: 1000,
  defaultPendingMinMs: 0,
});

setRouter(router);
trackPageViews(router);

const cleanupOnBoundaryChange = (current?: BoundaryType, pending?: BoundaryType) => {
  if (!current || !pending || current === pending) return;
  sheeter.getState().remove(undefined, { isCleanup: true });
  navigationStore.getState().setNavSheetOpen(null);
  if (pending === 'public') {
    // Release leadership so a follower tab is promoted and keeps the SSE alive.
    streamManager.disconnect();
    releaseTabLeadership();
  }
};

let isForward = true;
router.history.subscribe(({ action }) => {
  isForward = action.type === 'PUSH' || action.type === 'REPLACE';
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

  // A forward navigation staying on the same leaf route has no scroll delta to mask.
  const fromLeafId = router.state.matches.at(-1)?.routeId;
  const toLeafId = pendingRoutes.at(-1)?.id;
  setSkipPageEnter(!!fromLeafId && fromLeafId === toLeafId && isForward);
});

// The router skips its scroll to top when a hash is set, also when the page has no element for that hash.
router.subscribe('onRendered', ({ pathChanged, toLocation }) => {
  if (!pathChanged || !isForward || !toLocation.hash || document.getElementById(toLocation.hash)) return;
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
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
    /** Order defaults to 0, lower first; ties keep route order. */
    navTab?: PlacementDescriptor;
    /** The URL fragment carries a share code: no third-party script runs while this route shows. */
    secretFragment?: true;
    /** Required on a tabbed layout route: its tab bar's slot in `appConfig.arrangements`. */
    tabsSlot?: Slot;
  }
}
