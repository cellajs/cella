// review:unreviewed

import type { InfiniteQueryExecuteOptions, QueryExecuteOptions, QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import { isSwitchOn } from 'shared';
import { userReadFraction } from 'shared/sync/sync-pace';
import { sleep } from 'shared/utils/sleep';
import { useStore } from 'zustand';
import { backgroundFillQueries } from '~/background-fill.app';
import type { ApiError } from '~/lib/api';
import { rateLimitWaitMs } from '~/lib/rate-limits';
import { canAccess, currentAccess } from '~/modules/entities/use-can';
import { memberQueryKeys, membersListQueryOptions } from '~/modules/memberships/query';
import type { UserMenuItem } from '~/modules/navigation/types';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { getRouteOrganizationId } from '~/query/lists/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import { streamManager } from '~/query/sync/stream-manager';
import { isOpaqueLane, msUntilRefetch } from '~/query/sync/sync-cursor';
import { whenVisible } from '~/utils/waits';

/** Options of a standard or an infinite query. */
export interface BackgroundFillQuery {
  queryKey: readonly unknown[];
  getNextPageParam?: unknown;
}

/** A menu item's channel with the organization and tenant above it; an organization's own id is both. */
export interface BackgroundFillPlace {
  tenantId: string;
  organizationId: string;
  channelId: string;
}

type SyncInfiniteCall = InfiniteQueryExecuteOptions<unknown, ApiError, unknown, QueryKey, unknown>;
type SyncSingleCall = QueryExecuteOptions<unknown, ApiError, unknown, unknown, QueryKey>;

const isInfiniteCall = (options: SyncInfiniteCall | SyncSingleCall): options is SyncInfiniteCall => 'getNextPageParam' in options;

/** Primes offline caches once the stream is live, the current organization first. */
async function runBackgroundFill(signal: AbortSignal): Promise<void> {
  // The fill waits a second for the page's own requests, and after a start over for this client's refetch moment.
  await sleep(Math.max(1000, msUntilRefetch()));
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
    await fillWithinRateLimit(item, signal);
  }

  for (const item of otherItems) {
    if (signal.aborted) return;
    // Staggered, so the background priming does not burst the server.
    await sleep(500);
    await fillWithinRateLimit(item, signal);
  }

  console.debug(`[BackgroundFill] Complete: ${routeItems.length} in the route's organization, ${otherItems.length} in others`);
}

/** Fills one item while the read rate limit leaves the user their share, else once its window ends. */
async function fillWithinRateLimit(item: UserMenuItem, signal: AbortSignal): Promise<void> {
  const wait = rateLimitWaitMs(userReadFraction);
  if (wait) console.debug(`[BackgroundFill] Waiting ${Math.ceil(wait / 1000)}s for the read rate limit`);
  await sleep(wait);
  if (!signal.aborted) await fillMenuItem(item);
}

const memberListLimit = 200;

/** True for a members list (`['member', 'list', …]`) or an invitations list, the same key behind `'invites'`. */
const listsPeople = (key: QueryKey) => [0, 1].some((at) => memberQueryKeys.list.base.every((part, i) => key[at + i] === part));

/** `'static'` fetches only a cold entry: a stale list would otherwise refetch on every stream-live event. */
async function fillMenuItem(item: UserMenuItem): Promise<void> {
  if (item.membership.hidden || item.archived) return;

  const { organizationId } = item.membership;
  // A channel's members and invitations answer 403 to a user whose roles read none of its people.
  const access = await currentAccess();
  const readsPeople = !access || canAccess(access, 'read', 'user', item);
  const place = { tenantId: item.tenantId, organizationId, channelId: item.id };
  const members = membersListQueryOptions({ ...place, channelType: item.entityType, limit: memberListLimit });
  const fills: BackgroundFillQuery[] = [members, ...backgroundFillQueries[item.entityType](place)];
  const queries = fills.filter(({ queryKey }) => {
    const product = productTypeOf(queryKey);
    // A list route of a product that is switched off answers 404.
    if (product && !isSwitchOn({ product })) return false;
    return readsPeople || !listsPeople(queryKey);
  });

  await Promise.allSettled(
    queries.map(async (source) => {
      const productType = productTypeOf(source.queryKey);
      const keepsStaleTime = productType && !isOpaqueLane({ organizationId, productType });
      const options: SyncInfiniteCall | SyncSingleCall = keepsStaleTime ? source : { ...source, staleTime: 'static' };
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

/** Primes offline caches once the stream is live; the stream connects in the app route's `beforeLoad`. */
export function BackgroundFill() {
  const streamStatus = useStore(streamManager.store, (state) => state.status);

  useEffect(() => {
    if (streamStatus === 'live') console.debug('[BackgroundFill] Connected and live');
    if (streamStatus === 'error') console.debug('[BackgroundFill] Connection error, will retry...');
  }, [streamStatus]);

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
