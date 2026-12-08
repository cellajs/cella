import type { InfiniteQueryExecuteOptions, QueryExecuteOptions, QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { EntityType } from 'shared';
import { useStore } from 'zustand';
import { backgroundFillQueries } from '~/entity-sync-queries.app';
import type { ApiError } from '~/lib/api';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import { canAccess, currentAccess } from '~/modules/entities/use-can';
import type { UserMenuItem } from '~/modules/me/types';
import { memberQueryKeys } from '~/modules/memberships/query';
import { productTypeOf } from '~/query/cache-migration';
import { getRouteOrganizationId } from '~/query/lists/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import { isOpaqueView } from '~/query/sync/catchup';
import { streamManager } from '~/query/sync/stream-manager';
import { syncStore } from '~/query/sync/sync-store';
import { waitFor, whenVisible } from '~/utils/wait-for';

/** Structural query shape used by the background fill for both standard and infinite queries. */
export type BackgroundFillQuery = { queryKey: readonly unknown[]; getNextPageParam?: unknown };

/** Input for building the set of queries to fill for a target entity. */
export interface BackgroundFillParams {
  targetEntityId: string;
  targetEntityType: EntityType;
  tenantId: string;
  currentOrganizationId: string;
}

type SyncInfiniteCall = InfiniteQueryExecuteOptions<unknown, ApiError, unknown, QueryKey, unknown>;
type SyncSingleCall = QueryExecuteOptions<unknown, ApiError, unknown, unknown, QueryKey>;

const isInfiniteCall = (options: SyncInfiniteCall | SyncSingleCall): options is SyncInfiniteCall => 'getNextPageParam' in options;

/** Seeds offline caches once the stream is live: the current organization first, then the rest. `signal` cancels on unmount or retrigger. */
async function runBackgroundFill(signal: AbortSignal): Promise<void> {
  // Starts a second after the stream went live, behind the requests of the page itself. After a start over it waits for
  // the refetch's moment, this client's slot in the audience's window, and for the tab to be visible: a hidden tab's
  // fill reads nothing until the tab is shown.
  const { refetchDueAt } = syncStore.getState();
  await waitFor(Math.max(1000, (refetchDueAt ?? 0) - Date.now()));
  await whenVisible();
  if (signal.aborted) return;

  // Menu comes from already-cached entity lists; imported dynamically to avoid HMR coupling.
  const { getMenuData } = await import('~/modules/navigation/menu-sheet/helpers/get-menu-data');
  const menu = await getMenuData();
  if (signal.aborted) return;

  const allItems = flattenMenuItems(menu);
  if (allItems.length === 0) return;

  const routeOrganizationId = getRouteOrganizationId();

  const routeItems = allItems.filter((item) => item.membership.organizationId === routeOrganizationId);
  const otherItems = allItems.filter((item) => item.membership.organizationId !== routeOrganizationId);

  for (const item of routeItems) {
    if (signal.aborted) return;
    await fillWithinBudget(item, signal);
  }

  for (const item of otherItems) {
    if (signal.aborted) return;
    // Staggered, so the background seeding does not burst the server.
    await waitFor(500);
    await fillWithinBudget(item, signal);
  }

  console.debug(`[BackgroundFill] Complete: ${routeItems.length} in the route's organization, ${otherItems.length} in others`);
}

/** Fills one item while the read budget leaves the user their share, else once its window ends. */
async function fillWithinBudget(item: UserMenuItem, signal: AbortSignal): Promise<void> {
  const wait = msUntilBudget('read', userReadShare);
  if (wait) console.debug(`[BackgroundFill] Waiting ${Math.ceil(wait / 1000)}s for the read budget`);
  await waitFor(wait);
  if (!signal.aborted) await fillMenuItem(item);
}

/** A members list (`['member', 'list', …]`) or an invitations list (the same behind `'invites'`): a channel's people. */
const listsPeople = (key: QueryKey) => [0, 1].some((at) => memberQueryKeys.list.base.every((part, i) => key[at + i] === part));

/**
 * Seeds the offline cache for one menu item. A product list reads on its own stale time: it fetches when it is cold or
 * marked for a refetch, and a fresh one is left to catchup. Any other query, and a product list of an opaque view,
 * reads with `staleTime: 'static'`, which fetches only a cold entry: a list that goes stale by time, such as the members
 * list, or one every catchup marks would otherwise fetch again on every stream-live event.
 */
async function fillMenuItem(item: UserMenuItem): Promise<void> {
  if (item.membership.hidden) return;

  const { organizationId } = item.membership;
  // A channel's members and invitations answer 403 to a user whose roles read none of its people.
  const access = await currentAccess();
  const readsPeople = !access || canAccess(access, 'read', 'user', item);
  const queries = backgroundFillQueries({
    targetEntityId: item.id,
    targetEntityType: item.entityType,
    tenantId: item.tenantId,
    currentOrganizationId: organizationId,
  }).filter((source) => readsPeople || !listsPeople(source.queryKey));

  await Promise.allSettled(
    queries.map(async (source) => {
      // The queries differ in key and data types, which no single options type holds: one cast to the call shapes, the `in` check picks the call.
      const productType = productTypeOf(source.queryKey);
      const ownFreshness = productType && !isOpaqueView(organizationId, productType);
      const options = (ownFreshness ? source : { ...source, staleTime: 'static' }) as SyncInfiniteCall | SyncSingleCall;
      return isInfiniteCall(options) ? await queryClient.infiniteQuery(options) : await queryClient.query(options);
    }),
  );
}

/** Parent items come before their submenu items. */
function flattenMenuItems(menu: Record<string, UserMenuItem[]>): UserMenuItem[] {
  const items: UserMenuItem[] = [];

  function collect(menuItems: UserMenuItem[]) {
    for (const item of menuItems) {
      items.push(item);
      if (item.submenu) collect(item.submenu);
    }
  }

  for (const section of Object.values(menu)) collect(section);

  return items;
}

/** Seeds offline caches once the stream is live: the app route's `beforeLoad` connects it, and StreamManager owns every reconnect. Mount in AppLayout. */
export function BackgroundFill() {
  const streamStatus = useStore(streamManager.store, (state) => state.status);

  useEffect(() => {
    if (streamStatus === 'live') console.debug('[BackgroundFill] Connected and live');
    if (streamStatus === 'error') console.debug('[BackgroundFill] Connection error, will retry...');
  }, [streamStatus]);

  // The cleanup aborts this fill on re-trigger or unmount.
  useEffect(() => {
    if (streamStatus !== 'live') return;
    const controller = new AbortController();
    runBackgroundFill(controller.signal).catch((error) => {
      if (!controller.signal.aborted) console.debug('[BackgroundFill] Background fill error:', error);
    });
    return () => controller.abort();
  }, [streamStatus]);

  return null;
}
