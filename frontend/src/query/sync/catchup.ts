// review:unreviewed

import type { CatchUpMyStreamResponse } from 'sdk';
import { appConfig, syncAwayMarginDays } from 'shared';
import { invalidateChannelDetails } from '~/modules/entities/channel-caches';
import { fetchMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { invalidateEmbeddingHosts, patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { getTenantIdForOrg } from '~/query/lists/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import { attachPendingPropagation, enqueueRange, flushViewNow } from '~/query/sync/fetch-prioritizer';
import { getSyncTier } from '~/query/sync/on-screen';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { forgetOpaqueViews, invalidateView, noteOpaqueView, startOver } from '~/query/sync/sync-cursor';
import { publishRowsMissed } from '~/query/sync/sync-events';
import { cursorOf, keepOrgs, setSignalVersion, signalVersionOf, syncStore, type View } from '~/query/sync/sync-store';
import { dayMs } from '~/utils/format-date';

/** Matches the stored orgs to the cached memberships: catchup declares one view per stored org and entity type. */
export function declareViewsFromMemberships(): void {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  // Prune only against a loaded cache: `data` is undefined until memberships arrive.
  if (!data) return;

  // A new organization's entry lets the next catchup declare its views and give them a start.
  keepOrgs(new Set(data.results.map((membership) => membership.organizationId)));
}

/** Gives each view a start, or reads the changes between its cursor and the server's frontier. */
export async function handleStreamCatchup(response: CatchUpMyStreamResponse): Promise<void> {
  const { organizations, views, generation } = response;
  const held = syncStore.getState();
  // The first catchup only takes the frontiers: the cache holds no more than what route loaders just read.
  const isFirstCatchup = held.caughtUpAt === null;

  const rebuilt = held.generation !== null && held.generation !== generation;
  // Away longer than a tombstone lives (less a margin), this device may hold rows whose tombstones are gone.
  const away = held.caughtUpAt !== null && Date.now() - held.caughtUpAt > (appConfig.retention.deletedDays - syncAwayMarginDays) * dayMs;
  if (rebuilt || away) {
    console.debug(`[Catchup] ${rebuilt ? 'The books were rebuilt' : 'Away longer than tombstones live'} → synced data refetched`);
    // Every client hears of a rebuild at once: each refetches at a random moment in the widest window the answer names.
    const spreadWindowMs = Math.max(0, ...Object.values(organizations).map((summary) => summary.spreadWindow ?? 0));
    startOver(rebuilt ? Math.random() * spreadWindowMs : 0);
  }
  syncStore.setState({ generation, caughtUpAt: Date.now() });
  forgetOpaqueViews();

  for (const { organizationId, productType, status, frontier = 0 } of views) {
    if (!hasEntityQueryKeys(productType)) continue;
    const view = { organizationId, productType };
    const viewKey = `${organizationId}:${productType}`;

    if (status === 'forbidden') {
      console.debug(`[Catchup] View ${viewKey}: forbidden → dropped`);
      continue;
    }

    if (status === 'opaque') {
      noteOpaqueView(view);
      const hint = organizations[organizationId]?.propagation?.find(({ embeddedProductType }) => embeddedProductType === productType);
      // Readable but not provably complete: an active list refetches, the others stay invalidated until opened.
      invalidateView(view, 'active', hint && Math.max(cursorOf(view) ?? 0, hint.untilSeq));
      if (hint?.update.length) invalidateEmbeddingHosts(productType, organizationId);
      console.debug(`[Catchup] View ${viewKey}: opaque → staleness fallback`);
      continue;
    }

    const cursor = cursorOf(view);
    if (cursor !== undefined && frontier <= cursor) continue;

    // Without a start nothing says what the cached rows miss, and without a cached list no read of the gap is worth it.
    if (cursor === undefined || !hasAnyCachedList(view)) {
      invalidateView(view, 'active', frontier);
      console.debug(
        `[Catchup] View ${viewKey}: ${cursor === undefined ? 'no start' : 'no cached list'} → frontier taken, cached queries invalidated`,
      );
      continue;
    }

    // Awaiting the viewed organization's flush lets the buffered changes drain into a reconciled cache.
    enqueueRange({
      ...view,
      tenantId: getTenantIdForOrg(organizationId),
      path: organizationId,
      afterSeq: cursor,
      untilSeq: frontier,
      hasCreates: false,
      spreadWindow: organizations[organizationId]?.spreadWindow,
    });

    const gap = `gap=${frontier - cursor}`;
    if (getSyncTier(organizationId, organizationId).min > 0) {
      console.debug(`[Catchup] View ${viewKey}: ${gap} → enqueued`);
      continue;
    }
    console.debug(`[Catchup] View ${viewKey}: ${gap} → ${await flushViewNow(productType, organizationId)}`);
  }

  const organizationIds = Object.keys(organizations);
  for (const organizationId of organizationIds) {
    const { signals, propagation } = organizations[organizationId];

    // An unstored version means a missed live signal: its handler runs once, without a frame.
    for (const [type, version] of Object.entries(signals)) {
      if (version === signalVersionOf(organizationId, type)) continue;
      setSignalVersion(organizationId, type, version);
      if (!isFirstCatchup) handleStreamSignal({ type, organizationId, subjectId: null }, true);
    }

    // Propagation runs after the range fetch of the embedded rows: a pending range carries the hint to its flush.
    if (!isFirstCatchup && propagation?.length) {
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

  if (isFirstCatchup) {
    console.debug(`[Catchup] First on this device: took the frontiers of ${views.length} views, ${organizationIds.length} orgs`);
    return;
  }

  const membershipChannelsBefore = membershipChannelKeys();
  invalidateChannelDetails(null, 'none');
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
  // A gained membership widens what this user reads beyond the rows the range read named: the cached lists refetch.
  for (const organizationId of orgsWithGainedChannel) {
    if (orgsWithLostChannel.has(organizationId)) continue;
    for (const entityType of getRegisteredProductEntityTypes()) {
      invalidateView({ organizationId, productType: entityType }, 'active');
    }
  }

  // Synced-row deltas miss what happened while disconnected: an exact recount re-anchors the counts.
  publishRowsMissed({ productTypes: getRegisteredProductEntityTypes() });
}

function membershipChannelKeys(): Set<string> {
  const data = queryClient.getQueryData(myMembershipsQueryOptions().queryKey);
  return new Set((data?.results ?? []).map((membership) => `${membership.organizationId}:${membership.channelId}`));
}

/** With no list cached, a range read has nothing to write but single rows. */
const hasAnyCachedList = ({ organizationId, productType }: View): boolean =>
  queryClient.getQueriesData({ queryKey: getEntityQueryKeys(productType).list.org(organizationId) }).some(([, data]) => data !== undefined);
