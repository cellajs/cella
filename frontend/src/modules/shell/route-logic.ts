// review:unreviewed

import { type ParsedLocation, redirect } from '@tanstack/react-router';
import { redeemLtiHandoff, type SignOutData } from 'sdk';
import { appConfig } from 'shared';
import type { NotificationLinkSearch } from 'shared/notification-link';
import { ApiError, isNetworkError } from '~/lib/api';
import { apiFetch } from '~/lib/api-client';
import { isEmbedded, keepEmbeddedSessionSecret, takeEmbeddedHandoffCode } from '~/lib/embedded-context';
import { memoryBoot } from '~/lib/memory-boot';
import { isPageVisible, pageVisibilityKnown, whenPageOpened } from '~/lib/page-visibility';
import { requireSession } from '~/modules/auth/route-logic';
import { getEmbeddedChannelRoute } from '~/modules/entities/channel-route';
import { loadMe, myMembershipsQueryOptions } from '~/modules/me/query';
import { getMenuData } from '~/modules/navigation/menu-sheet/helpers/get-menu-data';
import { unseenCountsQueryOptions } from '~/modules/seen/query';
import { userStore } from '~/modules/user/user-store';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { localUserStorageReady } from '~/query/local-user-storage';
import { queryClient } from '~/query/query-client';
import { streamManager } from '~/query/sync/stream-manager';
import type { RouteCause } from '~/routes/-router-instance';

/** The sign-in gate of every page under the app layout, then the boot on entry. */
export async function appLayoutBeforeLoad({ location, cause }: { location: ParsedLocation; cause: RouteCause }): Promise<void> {
  if (location.pathname === '/' && !userStore.getState().user) {
    if (!userStore.getState().lastUser) throw redirect({ to: '/about', replace: true });
    // Probes /me first: after a backend-driven sign-in the store is empty while the cookie is valid.
    try {
      await loadMe();
    } catch {
      throw redirect({ to: '/auth/authenticate', replace: true });
    }
  }
  await requireSession(location);
  if (cause === 'enter') await startSignedInApp();
}

/** Set once: the redirect from `/embed/n` enters the layout again. */
let waitsForOpening = false;

async function startSignedInApp(): Promise<void> {
  // Catchup needs the restored cache: it treats a list not restored yet as uncached and skips its gap for good.
  await localUserStorageReady();
  if (memoryBoot) return;
  // Start stream early so catchup runs in parallel with route loaders
  if (isPageVisible() || !isEmbedded) void streamManager.connect();
  else if (!waitsForOpening) {
    waitsForOpening = true;
    void whenPageOpened().then(goLive);
  }
  // Only a 401 disconnects: a disconnected stream does not reconnect by itself.
  loadMe().catch((error) => {
    if (error instanceof ApiError && error.status === 401) streamManager.disconnect();
  });
}

/** Connects a page that loaded ahead: catchup covers its synced lists, and what else it holds may be minutes old. */
function goLive(): void {
  void streamManager.connect();
  void queryClient.invalidateQueries({ predicate: ({ queryKey }) => !productTypeOf(queryKey) });
}

export async function appLayoutLoader(cause: RouteCause): Promise<void> {
  if (cause !== 'enter') return;

  void queryClient.query(unseenCountsQueryOptions()).catch(() => {});
  await getMenuData();
}

/** Hydrates the user without blocking paint on `/me`; the query cache reports a failure. */
export function publicLayoutBeforeLoad({ location, cause }: { location: ParsedLocation; cause: RouteCause }): void {
  if (cause !== 'enter' || location.pathname === '/auth/sign-out') return;
  loadMe().catch(() => {});
}

const signOutPath: SignOutData['url'] = '/auth/sign-out';

/**
 * A frame cannot sign anyone in: a visit without a session ends in the error notice for `embedded_session_missing`.
 * @throws `embedded_handoff_failed` on a network failure after taking the code: only a new launch brings a new code.
 */
export async function embedLayoutBeforeLoad(cause: RouteCause): Promise<void> {
  if (!userStore.getState().user) {
    const code = takeEmbeddedHandoffCode();
    try {
      if (code) {
        // A page out of view says so on its requests, from this one on
        await pageVisibilityKnown();
        keepEmbeddedSessionSecret((await redeemLtiHandoff({ body: { code } })).token);
        // The session serves this iframe alone: it ends when the iframe goes, unless the back-forward cache keeps the page.
        // Sent inside the event, without the SDK's awaits: an iframe the platform removes runs nothing after it.
        window.addEventListener('pagehide', (event) => {
          if (!event.persisted) void apiFetch(`${appConfig.apiUrl}${signOutPath}`, { method: 'POST', keepalive: true }).catch(() => {});
        });
      }
      await loadMe();
    } catch (error) {
      if (code && isNetworkError(error)) throw Object.assign(new Error(), { name: 'embedded_handoff_failed' });
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      throw Object.assign(new Error(), { name: 'embedded_session_missing' });
    }
  }
  if (cause === 'enter') await startSignedInApp();
}

/** `useCan` shapes a page's controls by the memberships: the first ones arrive before the page does. A failed read still opens it. */
export async function embedLayoutLoader(cause: RouteCause): Promise<void> {
  if (cause !== 'enter') return;

  const options = myMembershipsQueryOptions();
  await queryClient.query({ ...options, staleTime: 'static' }).catch(() => {});
  void queryClient.query(options).catch(() => {});
}

/** A finished LTI launch lands on `/embed/n`, which forwards to the channel's embedded page. */
export function embeddedLinkBeforeLoad(search: NotificationLinkSearch): never {
  const route = getEmbeddedChannelRoute(search);
  throw redirect({ to: route.to, params: route.params, replace: true });
}
