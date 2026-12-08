import type { CatchUpMyStreamResponse, ListMyMembershipsResponse } from 'sdk';
import { appConfig, type ProductEntityType, syncAwayMarginDays } from 'shared';
import { meKeys } from '~/modules/me/query';
import { seenKeys } from '~/modules/seen/helpers';
import { type EntityQueryKeys, getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { getRouteOrganizationId, getTenantIdForOrg } from '~/query/basic/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import * as cacheOps from '~/query/realtime/cache-ops';
import { attachPendingPropagation, enqueueCatchupRange, flushChannelViewNow, resetFetchPrioritizer } from '~/query/realtime/fetch-prioritizer';
import * as membershipOps from '~/query/realtime/membership-ops';
import { invalidateEmbeddingHosts, propagateEmbeddings } from '~/query/realtime/propagation';
import { handleStreamSignal } from '~/query/realtime/signal-handlers';
import { getSyncTier } from '~/query/realtime/sync-priority';
import { syncStore } from '~/query/realtime/sync-store';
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

/** Scopes the last catchup answered `opaque`: every connection marks their lists again. */
const opaqueScopes = new Set<string>();

/** True when the last catchup answered `opaque`: the background fill skips the scope's marked lists. */
export const isOpaqueScope = (organizationId: string, entityType: ProductEntityType): boolean => opaqueScopes.has(`${organizationId}:${entityType}`);

/** Cursors advance only after ingestion, invalidation handoff, or an intentional cache-free skip. */
export async function processStreamCatchup(response: CatchUpMyStreamResponse): Promise<void> {
  const { organizations, views } = response;
  const syncState = syncStore.getState();
  // The first catchup stores the frontiers as baselines: the cache holds only what route loaders read.
  const baselineOnly = syncState.caughtUpAt === null;

  // The widest window of the organizations the answer names, in which this client's refetch falls at random.
  const spreadWindowMs = Math.max(0, ...Object.values(organizations).map((summary) => summary.spreadWindow ?? 0));
  const generationReset = syncState.adoptGeneration(response.generation, spreadWindowMs);
  // Away longer than a tombstone lives (less a margin), this device may hold rows whose tombstones are gone.
  const awayReset = syncState.startOverIfAway((appConfig.retention.deletedItemsDays - syncAwayMarginDays) * dayMs);
  if (awayReset) console.debug('[CatchupProcessor] Away longer than tombstones live → cursors reset, synced data refetched');
  // Only a start over drops pending ranges: flushing them would move a new cursor past unread changes.
  if (generationReset || awayReset) resetFetchPrioritizer();
  const refetchPending = armPendingRefetch();
  syncState.markCaughtUp();
  opaqueScopes.clear();

  for (const answer of views) {
    const { organizationId, productType } = answer;
    if (!hasEntityQueryKeys(productType)) continue;
    const viewKey = `${organizationId}:${productType}`;

    if (answer.status === 'forbidden') {
      console.debug(`[CatchupProcessor] View ${viewKey}: forbidden → dropped`);
      continue;
    }

    const keys = getEntityQueryKeys(productType);

    if (answer.status === 'opaque') {
      opaqueScopes.add(viewKey);
      // Settles the cursor before the lists refetch: their reads find no cursor move to read again.
      const hint = organizations[organizationId]?.propagation?.find(({ embeddedProductType }) => embeddedProductType === productType);
      if (!baselineOnly && hint) settleOpaqueHint(organizationId, hint, keys);
      // Readable but not provably complete: an active list refetches, the others stay marked until opened.
      if (!baselineOnly && !refetchPending && hasAnyCachedList(keys, organizationId)) {
        cacheOps.invalidateEntityListForOrg(keys, organizationId, 'active');
      }
      console.debug(`[CatchupProcessor] View ${viewKey}: opaque → staleness fallback`);
      continue;
    }

    const frontier = answer.frontier ?? 0;
    const clientCursor = syncState.getOrgSeq(organizationId, productType);

    // A list read before the stream went live refetches when the frontier is above 0 and no start-over refetch is due.
    if (baselineOnly || clientCursor === 0) {
      if (!refetchPending && frontier > 0 && hasAnyCachedList(keys, organizationId)) {
        cacheOps.invalidateEntityListForOrg(keys, organizationId, 'active');
        console.debug(`[CatchupProcessor] View ${viewKey}: first session → full refetch`);
      }
      syncState.setOrgSeq(organizationId, productType, frontier);
      continue;
    }

    if (frontier <= clientCursor) continue;

    const tenantId = getTenantIdForOrg(organizationId);

    // The connection waits for the database restore: no list is on disk either, and the next read fetches it whole.
    if (!hasAnyCachedList(keys, organizationId)) {
      syncState.setOrgSeq(organizationId, productType, frontier);
      console.debug(`[CatchupProcessor] View ${viewKey}: no cached list → skip range fetch`);
      continue;
    }

    // The viewing org's flush is awaited: `waitForActiveCatchup` resolves against a reconciled cache.
    enqueueCatchupRange({
      productType,
      organizationId,
      tenantId,
      channelId: null,
      path: organizationId,
      afterSeq: clientCursor,
      untilSeq: frontier,
      hasCreates: false,
      spreadWindow: organizations[organizationId]?.spreadWindow,
    });

    if (getSyncTier(organizationId, null).min > 0) {
      console.debug(`[CatchupProcessor] View ${viewKey}: gap=${frontier - clientCursor} → enqueued`);
      continue;
    }

    const outcome = await flushChannelViewNow(productType, organizationId, null);
    console.debug(`[CatchupProcessor] View ${viewKey}: gap=${frontier - clientCursor} → ${outcome}`);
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
        if (!attachPendingPropagation(hint.embeddedProductType, organizationId, hint)) propagateEmbeddings(hint);
      }
    }
  }

  if (baselineOnly) {
    console.debug(`[CatchupProcessor] Baseline: stored cursors for ${views.length} views, ${organizationIds.length} orgs`);
    return;
  }

  const membershipChannelsBefore = membershipChannelKeys();
  membershipOps.markChannelDetailsStale();
  await membershipOps.fetchMemberships();

  // A lost membership removes the org's product lists: surviving rows refetch under the current permissions.
  const membershipChannelsAfter = membershipChannelKeys();
  const orgsWithLostChannel = new Set(
    [...membershipChannelsBefore].filter((key) => !membershipChannelsAfter.has(key)).map((key) => key.split(':')[0]),
  );
  for (const organizationId of orgsWithLostChannel) {
    for (const entityType of getRegisteredProductEntityTypes()) {
      queryClient.removeQueries({ queryKey: getEntityQueryKeys(entityType).list.org(organizationId) });
    }
  }

  // Synced-row deltas miss what happened while disconnected: an exact recount re-anchors the counts.
  queryClient.invalidateQueries({ queryKey: seenKeys.unseenCounts });
}

/** An opaque scope has no frontier: moving the cursor to `untilSeq` makes the next hint name only newer rows. */
function settleOpaqueHint(organizationId: string, { embeddedProductType, update, untilSeq }: PropagationHint, keys: EntityQueryKeys): void {
  const syncState = syncStore.getState();
  syncState.setOrgSeq(organizationId, embeddedProductType, Math.max(syncState.getOrgSeq(organizationId, embeddedProductType), untilSeq));
  if (update.length === 0) return;
  invalidateEmbeddingHosts(embeddedProductType, organizationId);
  for (const id of update) cacheOps.invalidateEntityDetail(id, keys, 'none');
}

function membershipChannelKeys(): Set<string> {
  const data = queryClient.getQueryData<ListMyMembershipsResponse>(meKeys.memberships);
  return new Set((data?.results ?? []).map((membership) => `${membership.organizationId}:${membership.channelId}`));
}

/** Mirrors the patch target of `fetchRangeAndPatch`: with nothing cached, a range fetch has nothing to patch. */
const hasAnyCachedList = (keys: EntityQueryKeys, organizationId: string): boolean =>
  queryClient.getQueriesData({ queryKey: keys.list.org(organizationId) }).some(([, data]) => data !== undefined);
