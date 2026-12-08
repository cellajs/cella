import type { CatchUpMyStreamResponse } from 'sdk';
import { appConfig, type ProductEntityType, syncAwayMarginDays } from 'shared';
import { markChannelDetailsStale } from '~/modules/entities/channel-caches';
import { fetchMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { getRouteOrganizationId, getTenantIdForOrg } from '~/query/lists/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import * as cacheOps from '~/query/sync/cache-ops';
import { attachPendingPropagation, enqueueRange, flushViewNow, resetFetchPrioritizer } from '~/query/sync/fetch-prioritizer';
import { getSyncTier } from '~/query/sync/on-screen';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { publishRowsMissed } from '~/query/sync/sync-events';
import { syncStore } from '~/query/sync/sync-store';
import { dayMs } from '~/utils/date-mini';
import { whenVisible } from '~/utils/wait-for';

type PropagationHint = NonNullable<CatchUpMyStreamResponse['organizations'][string]['propagation']>[number];

let refetchTimer: ReturnType<typeof setTimeout> | undefined;

/** `refetchDueAt` stays stored until the refetch runs: the catchup after a reload or a closed tab arms it again. */
function armPendingRefetch(): boolean {
  clearTimeout(refetchTimer);
  const { refetchDueAt } = syncStore.getState();
  if (refetchDueAt === null) return false;
  refetchTimer = setTimeout(() => void refetchSyncedCache(), refetchDueAt - Date.now());
  return true;
}

/** Beyond the route organization's, lists stay marked until the background fill or their opening reads them. */
async function refetchSyncedCache(): Promise<void> {
  const synced = getRegisteredProductEntityTypes().map(getEntityQueryKeys);
  for (const keys of synced) {
    queryClient.invalidateQueries({ queryKey: keys.list.base, refetchType: 'none' });
    queryClient.invalidateQueries({ queryKey: keys.detail.base, refetchType: 'none' });
  }
  syncStore.getState().markRefetched();

  await whenVisible();
  const routeOrganizationId = getRouteOrganizationId();
  for (const keys of synced) {
    if (routeOrganizationId) cacheOps.invalidateEntityListForOrg(keys, routeOrganizationId, 'active');
    queryClient.invalidateQueries({ queryKey: keys.detail.base, refetchType: 'active' });
  }
}

/** The `${organizationId}:${entityType}` views the last catchup answered `opaque`: every connection marks their lists again. */
const opaqueViews = new Set<string>();

/** Whether the last catchup answered this view `opaque`: the background fill then leaves its marked lists to be read when opened. */
export const isOpaqueView = (organizationId: string, entityType: ProductEntityType): boolean => opaqueViews.has(`${organizationId}:${entityType}`);

/** Matches the stored orgs to the cached memberships: catchup declares one view per stored org and entity type. */
export function declareViewsFromMemberships(): void {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  // Prune only against a loaded cache: `data` is undefined until memberships arrive.
  if (!data) return;

  const store = syncStore.getState();
  const memberOrganizationIds = new Set(data.results.map((membership) => membership.organizationId));
  for (const organizationId of Object.keys(syncStore.getState().orgs)) {
    if (!memberOrganizationIds.has(organizationId)) store.removeOrg(organizationId);
  }
  // An organization the store has not seen gets its entry here: the catchup that follows declares its views and stores their baselines.
  for (const organizationId of memberOrganizationIds) if (!syncStore.getState().orgs[organizationId]) store.trackOrg(organizationId);
}

/** Cursors advance only after ingestion, invalidation handoff, or an intentional cache-free skip. */
export async function handleStreamCatchup(response: CatchUpMyStreamResponse): Promise<void> {
  const { organizations, views } = response;
  const syncState = syncStore.getState();
  // The first catchup stores the frontiers as baselines: the cache holds only what route loaders read.
  const baselineOnly = syncState.caughtUpAt === null;

  // The widest window of the organizations the answer names, in which this client's refetch falls at random.
  const spreadWindowMs = Math.max(0, ...Object.values(organizations).map((summary) => summary.spreadWindow ?? 0));
  const generationReset = syncState.adoptGeneration(response.generation, spreadWindowMs);
  // Away longer than a tombstone lives (less a margin), this device may hold rows whose tombstones are gone.
  const awayReset = syncState.startOverIfAway((appConfig.retention.deletedItemsDays - syncAwayMarginDays) * dayMs);
  if (awayReset) console.debug('[Catchup] Away longer than tombstones live → cursors reset, synced data refetched');
  // Only a start over drops pending ranges: flushing them would move a new cursor past unread changes.
  if (generationReset || awayReset) resetFetchPrioritizer();
  const refetchPending = armPendingRefetch();
  syncState.markCaughtUp();
  opaqueViews.clear();

  for (const answer of views) {
    const { organizationId, productType } = answer;
    if (!hasEntityQueryKeys(productType)) continue;
    const viewKey = `${organizationId}:${productType}`;

    if (answer.status === 'forbidden') {
      console.debug(`[Catchup] View ${viewKey}: forbidden → dropped`);
      continue;
    }

    const keys = getEntityQueryKeys(productType);

    if (answer.status === 'opaque') {
      opaqueViews.add(viewKey);
      // Settles the cursor before the lists refetch: their reads find no cursor move to read again.
      const hint = organizations[organizationId]?.propagation?.find(({ embeddedProductType }) => embeddedProductType === productType);
      if (!baselineOnly && hint) settleOpaqueHint(organizationId, hint, keys);
      // Readable but not provably complete: an active list refetches, the others stay marked until opened.
      if (!baselineOnly && !refetchPending && hasAnyCachedList(keys, organizationId)) {
        cacheOps.invalidateEntityListForOrg(keys, organizationId, 'active');
      }
      console.debug(`[Catchup] View ${viewKey}: opaque → staleness fallback`);
      continue;
    }

    const frontier = answer.frontier ?? 0;
    const clientCursor = syncState.getCursor(organizationId, productType);

    // A list read before the stream went live refetches when the frontier is above 0 and no start-over refetch is due.
    if (baselineOnly || clientCursor === 0) {
      if (!refetchPending && frontier > 0 && hasAnyCachedList(keys, organizationId)) {
        cacheOps.invalidateEntityListForOrg(keys, organizationId, 'active');
        console.debug(`[Catchup] View ${viewKey}: first session → full refetch`);
      }
      syncState.moveCursor(organizationId, productType, frontier);
      continue;
    }

    if (frontier <= clientCursor) continue;

    const tenantId = getTenantIdForOrg(organizationId);

    // A connection waits for the bound database's restore: no list of this view is on disk either, and the next read fetches it whole.
    if (!hasAnyCachedList(keys, organizationId)) {
      syncState.moveCursor(organizationId, productType, frontier);
      console.debug(`[Catchup] View ${viewKey}: no cached list → skip range fetch`);
      continue;
    }

    // Every gap goes through the fetch prioritizer; the viewing org flushes now and is awaited, and the buffered changes then drain into a reconciled cache.
    enqueueRange({
      productType,
      organizationId,
      tenantId,
      path: organizationId,
      afterSeq: clientCursor,
      untilSeq: frontier,
      hasCreates: false,
      spreadWindow: organizations[organizationId]?.spreadWindow,
    });

    if (getSyncTier(organizationId, organizationId).min > 0) {
      console.debug(`[Catchup] View ${viewKey}: gap=${frontier - clientCursor} → enqueued`);
      continue;
    }

    const outcome = await flushViewNow(productType, organizationId);
    console.debug(`[Catchup] View ${viewKey}: gap=${frontier - clientCursor} → ${outcome}`);
  }

  const organizationIds = Object.keys(organizations);
  for (const organizationId of organizationIds) {
    const { signals, propagation } = organizations[organizationId];

    // An unstored version means a missed live signal: its handler runs once, without a frame.
    for (const [type, version] of Object.entries(signals)) {
      if (version === syncState.getSignalVersion(organizationId, type)) continue;
      syncState.setSignalVersion(organizationId, type, version);
      if (!baselineOnly) handleStreamSignal({ type, organizationId, subjectId: null }, true);
    }

    // Propagation runs after the range fetch of the embedded rows: a pending range carries the hint to its flush.
    if (!baselineOnly && propagation?.length) {
      for (const hint of propagation) {
        // More rows changed than a hint names.
        if (hint.overflow) {
          invalidateEmbeddingHosts(hint.embeddedProductType, organizationId);
          continue;
        }
        if (!attachPendingPropagation(hint.embeddedProductType, organizationId, hint)) patchEmbeddingHosts(hint);
      }
    }
  }

  if (baselineOnly) {
    console.debug(`[Catchup] Baseline: stored cursors for ${views.length} views, ${organizationIds.length} orgs`);
    return;
  }

  const membershipChannelsBefore = membershipChannelKeys();
  markChannelDetailsStale();
  await fetchMemberships();

  // A lost membership removes the org's product lists: surviving rows refetch under the current permissions.
  const membershipChannelsAfter = membershipChannelKeys();
  const organizationsOf = (keys: string[]) => new Set(keys.map((key) => key.split(':')[0]));
  const orgsWithLostChannel = organizationsOf([...membershipChannelsBefore].filter((key) => !membershipChannelsAfter.has(key)));
  const orgsWithGainedChannel = organizationsOf([...membershipChannelsAfter].filter((key) => !membershipChannelsBefore.has(key)));
  for (const organizationId of orgsWithLostChannel) {
    for (const entityType of getRegisteredProductEntityTypes()) {
      queryClient.removeQueries({ queryKey: getEntityQueryKeys(entityType).list.org(organizationId) });
    }
  }
  // A gained membership widens what this user reads there, and the range read named only the rows that changed: the cached lists refetch.
  for (const organizationId of orgsWithGainedChannel) {
    if (orgsWithLostChannel.has(organizationId)) continue;
    for (const entityType of getRegisteredProductEntityTypes()) {
      cacheOps.invalidateEntityListForOrg(getEntityQueryKeys(entityType), organizationId, 'active');
    }
  }

  // Synced-row deltas miss what happened while disconnected: an exact recount re-anchors the counts.
  publishRowsMissed({ productTypes: getRegisteredProductEntityTypes() });
}

/**
 * An opaque view's embedding hint, which gets no frontier: the cursor moves to the highest position the hint read, and
 * the next hint names only newer rows. Nothing fetched the updated rows: the host lists refetch and the updated rows'
 * own cached details are marked. The hint's removals still propagate.
 */
function settleOpaqueHint(organizationId: string, { embeddedProductType, update, untilSeq }: PropagationHint, keys: EntityKeys): void {
  const syncState = syncStore.getState();
  syncState.moveCursor(organizationId, embeddedProductType, Math.max(syncState.getCursor(organizationId, embeddedProductType), untilSeq));
  if (update.length === 0) return;
  invalidateEmbeddingHosts(embeddedProductType, organizationId);
  for (const id of update) cacheOps.markDetailStale(id, keys);
}

function membershipChannelKeys(): Set<string> {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  return new Set((data?.results ?? []).map((membership) => `${membership.organizationId}:${membership.channelId}`));
}

/** Mirrors the patch target of `fetchRangeAndPatch`: with nothing cached, a range fetch has nothing to patch. */
const hasAnyCachedList = (keys: EntityKeys, organizationId: string): boolean =>
  queryClient.getQueriesData({ queryKey: keys.list.org(organizationId) }).some(([, data]) => data !== undefined);
