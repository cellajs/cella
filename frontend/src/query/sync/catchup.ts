import type { CatchUpMyStreamResponse } from 'sdk';
import { appConfig, type ProductEntityType, syncAwayMarginDays } from 'shared';
import { markChannelDetailsStale } from '~/modules/entities/channel-caches';
import { fetchMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, propagateEmbeddings } from '~/query/lists/embedding-hosts';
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

/**
 * Arms the start over's refetch for the moment the store holds, at once when it has passed. The moment stays stored
 * until the refetch ran, so the catchup after a reload, a closed tab or a suspended phone arms it again.
 * @returns whether a refetch waits.
 */
function armPendingRefetch(): boolean {
  clearTimeout(refetchTimer);
  const { refetchDueAt } = syncStore.getState();
  if (refetchDueAt === null) return false;
  refetchTimer = setTimeout(() => void refetchSyncedCache(), refetchDueAt - Date.now());
  return true;
}

/**
 * The start over's refetch through the sync tiers: every synced list and detail is marked, so one opened later reads
 * then, and the route organization's lists and the details on screen read now, in a visible tab, or once a hidden tab
 * is shown. Other organizations' lists wait for the background fill or their opening.
 */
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

/** The `${organizationId}:${entityType}` scopes the last catchup answered `opaque`: every connection marks their lists again. */
const opaqueScopes = new Set<string>();

/** Whether the last catchup answered this scope `opaque`: the background fill then leaves its marked lists to be read when opened. */
export const isOpaqueScope = (organizationId: string, entityType: ProductEntityType): boolean => opaqueScopes.has(`${organizationId}:${entityType}`);

/** Matches the stored organizations to the membership cache before each catchup request: the catchup declares a view per stored organization and type. */
export function declareViewsFromMemberships(): void {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  // Prune stored orgs the caller is not a member of, but only against a loaded cache: `data` is undefined until memberships arrive.
  if (!data) return;

  const store = syncStore.getState();
  const memberOrganizationIds = new Set(data.results.map((membership) => membership.organizationId));
  for (const organizationId of Object.keys(syncStore.getState().orgs)) {
    if (!memberOrganizationIds.has(organizationId)) store.removeOrg(organizationId);
  }
  // An organization the store has not seen gets its entry here: the catchup that follows declares its views and stores their baselines.
  for (const organizationId of memberOrganizationIds) if (!syncStore.getState().orgs[organizationId]) store.trackOrg(organizationId);
}

/**
 * Readable views fetch their gap when their frontier advances; other statuses expose no frontier.
 * Cursors advance only after ingestion, invalidation handoff, or an intentional cache-free skip.
 */
export async function processStreamCatchup(response: CatchUpMyStreamResponse): Promise<void> {
  const { organizations, views } = response;
  const syncState = syncStore.getState();
  // Before this device's first catchup its cache holds only what route loaders read: that catchup stores the frontiers as baselines.
  const baselineOnly = syncState.caughtUpAt === null;

  // The widest window of the organizations the answer names: the one audience this client's refetch joins.
  const spreadWindowMs = Math.max(0, ...Object.values(organizations).map((summary) => summary.spreadWindow ?? 0));
  const generationReset = syncState.adoptGeneration(response.generation, spreadWindowMs);
  // Away longer than a tombstone lives, less the margin, this device may hold rows whose tombstones the server has since removed.
  const awayReset = syncState.startOverIfAway((appConfig.retention.deletedItemsDays - syncAwayMarginDays) * dayMs);
  if (awayReset) console.debug('[CatchupProcessor] Away longer than tombstones live → cursors reset, synced data refetched');
  // Only a start over drops the pending ranges: after a rebuild their positions name other rows, and a flush would move a new cursor past unread changes.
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
      // Before the lists refetch: a list read in flight then finds no cursor move to read again.
      const hint = organizations[organizationId]?.propagation?.find(({ embeddedProductType }) => embeddedProductType === productType);
      if (!baselineOnly && hint) settleOpaqueHint(organizationId, hint, keys);
      // Readable but not provably complete, with no numbers to compare: an actively viewed list refetches, the others stay marked until opened.
      if (!baselineOnly && !refetchPending && hasAnyCachedList(keys, organizationId)) {
        cacheOps.invalidateEntityListForOrg(keys, organizationId, 'active');
      }
      console.debug(`[CatchupProcessor] View ${viewKey}: opaque → staleness fallback`);
      continue;
    }

    const frontier = answer.frontier ?? 0;
    const clientCursor = syncState.getOrgSeq(organizationId, productType);

    // First session for this view: the frontier is the baseline. A list cached already was read before the stream was live and
    // refetches, unless the frontier is 0: no change exists that the read could have missed. A pending start over's refetch covers it.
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

    // A connection waits for the bound database's restore: no list of this scope is on disk either, and the next read fetches it whole.
    if (!hasAnyCachedList(keys, organizationId)) {
      syncState.setOrgSeq(organizationId, productType, frontier);
      console.debug(`[CatchupProcessor] View ${viewKey}: no cached list → skip range fetch`);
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
      console.debug(`[CatchupProcessor] View ${viewKey}: gap=${frontier - clientCursor} → enqueued`);
      continue;
    }

    const outcome = await flushViewNow(productType, organizationId);
    console.debug(`[CatchupProcessor] View ${viewKey}: gap=${frontier - clientCursor} → ${outcome}`);
  }

  const organizationIds = Object.keys(organizations);
  for (const organizationId of organizationIds) {
    const { signals, propagation } = organizations[organizationId];

    // A version this client has not stored means it missed a live signal: its handler runs once, without a frame.
    for (const [type, version] of Object.entries(signals)) {
      if (version === syncState.getSignalVersion(organizationId, type)) continue;
      syncState.setSignalVersion(organizationId, type, version);
      if (!baselineOnly) handleStreamSignal({ type, organizationId, subjectId: null }, true);
    }

    // Propagation runs after the range fetch that carries the fresh embedded rows: now for the viewing org, whose flush was awaited above, and at flush for a background org whose range is still pending.
    if (!baselineOnly && propagation?.length) {
      for (const hint of propagation) {
        // More rows changed than a hint names: the host lists refetch, embedded copies included.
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
  markChannelDetailsStale();
  await fetchMemberships();

  // Remove org product caches after membership loss so surviving rows refetch under current permissions; the org prefix covers home and filtered lists.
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

  // Synced-row deltas miss what happened while disconnected, such as other-device seen-marks, so an exact recount re-anchors the counts.
  publishRowsMissed({ productTypes: getRegisteredProductEntityTypes() });
}

/**
 * An opaque scope's embedding hint, which gets no frontier: the cursor moves to the highest position the hint read, so
 * the next hint names only newer rows. Nothing fetched the updated rows, so the host lists refetch and the updated
 * rows' own cached details are marked; the hint's removals still propagate.
 */
function settleOpaqueHint(organizationId: string, { embeddedProductType, update, untilSeq }: PropagationHint, keys: EntityKeys): void {
  const syncState = syncStore.getState();
  syncState.setOrgSeq(organizationId, embeddedProductType, Math.max(syncState.getOrgSeq(organizationId, embeddedProductType), untilSeq));
  if (update.length === 0) return;
  invalidateEmbeddingHosts(embeddedProductType, organizationId);
  for (const id of update) cacheOps.invalidateEntityDetail(id, keys, 'none');
}

/** Channel identities the caller currently has membership in, as `${organizationId}:${channelId}`. */
function membershipChannelKeys(): Set<string> {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  return new Set((data?.results ?? []).map((membership) => `${membership.organizationId}:${membership.channelId}`));
}

/** Mirrors the patch target of fetchRangeAndPatch: with nothing cached, a range fetch has nothing to patch. */
const hasAnyCachedList = (keys: EntityKeys, organizationId: string): boolean =>
  queryClient.getQueriesData({ queryKey: keys.list.org(organizationId) }).some(([, data]) => data !== undefined);
