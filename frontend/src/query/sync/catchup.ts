// review:unreviewed

import type { CatchUpMyStreamResponse } from 'sdk';
import { appConfig, syncAwayMarginDays } from 'shared';
import { invalidateChannelDetails } from '~/modules/entities/channel-caches';
import { getCachedMemberships, refetchMemberships } from '~/modules/me/memberships-cache';
import { invalidateEmbeddingHosts, patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { getTenantIdForOrg } from '~/query/lists/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import { attachPendingPropagation, enqueueRange, flushLaneNow } from '~/query/sync/fetch-prioritizer';
import { getSyncTier } from '~/query/sync/on-screen';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { forgetOpaqueLanes, invalidateLane, noteOpaqueLane, noteRoles, startOver } from '~/query/sync/sync-cursor';
import { emitRowsMissed } from '~/query/sync/sync-events';
import { cursorOf, keepOrgs, type Lane, setSignalCounter, signalCounterOf, syncStore } from '~/query/sync/sync-store';
import { dayMs } from '~/utils/format-date';

/** Matches the stored orgs to the cached memberships: catchup declares one lane per stored org and entity type. */
export function declareLanesFromMemberships(): void {
  const memberships = getCachedMemberships();
  // Prune only against a loaded cache: null until memberships arrive.
  if (!memberships) return;

  // A new organization's entry lets the next catchup declare its lanes and give them a start.
  keepOrgs(new Set(memberships.map((membership) => membership.organizationId)));
}

/** Gives each lane a start, or reads the changes between its cursor and the server's frontier. */
export async function handleStreamCatchup(response: CatchUpMyStreamResponse): Promise<void> {
  const { organizations, lanes, generation } = response;
  const held = syncStore.getState();
  // The first catchup only takes the frontiers: the cache holds no more than what route loaders just read.
  const isFirstCatchup = held.caughtUpAt === null;

  const rebuilt = held.generation !== null && held.generation !== generation;
  // Away longer than a tombstone lives (less a margin), this device may hold rows whose tombstones are gone.
  const away = held.caughtUpAt !== null && Date.now() - held.caughtUpAt > (appConfig.retention.deletedDays - syncAwayMarginDays) * dayMs;
  if (rebuilt || away) {
    console.debug(`[Catchup] ${rebuilt ? 'The books were rebuilt' : 'Away longer than tombstones live'} → synced data refetched`);
    // Every client hears of a rebuild at once: each refetches at a random moment in the widest window the answer names.
    const spreadWindowMs = Math.max(0, ...Object.values(organizations).map((organization) => organization.spreadWindow ?? 0));
    startOver(rebuilt ? Math.random() * spreadWindowMs : 0);
  }
  syncStore.setState({ generation, caughtUpAt: Date.now() });
  forgetOpaqueLanes();

  for (const { organizationId, productType, status, frontier = 0 } of lanes) {
    if (!hasEntityQueryKeys(productType)) continue;
    const lane = { organizationId, productType };
    const laneKey = `${organizationId}:${productType}`;

    if (status === 'forbidden') {
      console.debug(`[Catchup] Lane ${laneKey}: forbidden → dropped`);
      continue;
    }

    if (status === 'opaque') {
      noteOpaqueLane(lane);
      const hint = organizations[organizationId]?.propagation?.find(({ embeddedProductType }) => embeddedProductType === productType);
      // Readable but not provably complete: an active list refetches, the others stay invalidated until opened.
      invalidateLane(lane, 'active', hint && Math.max(cursorOf(lane) ?? 0, hint.untilSeq));
      if (hint?.update.length) invalidateEmbeddingHosts(productType, organizationId);
      console.debug(`[Catchup] Lane ${laneKey}: opaque → staleness fallback`);
      continue;
    }

    const cursor = cursorOf(lane);
    if (cursor !== undefined && frontier <= cursor) continue;

    // Without a start nothing says what the cached rows miss, and without a cached list no read of the gap is worth it.
    if (cursor === undefined || !hasAnyCachedList(lane)) {
      invalidateLane(lane, 'active', frontier);
      console.debug(
        `[Catchup] Lane ${laneKey}: ${cursor === undefined ? 'no start' : 'no cached list'} → frontier taken, cached queries invalidated`,
      );
      continue;
    }

    // Awaiting the viewed organization's flush lets the buffered changes drain into a reconciled cache.
    enqueueRange({
      ...lane,
      tenantId: getTenantIdForOrg(organizationId),
      path: organizationId,
      afterSeq: cursor,
      untilSeq: frontier,
      hasCreates: false,
      spreadWindow: organizations[organizationId]?.spreadWindow,
    });

    const gap = `gap=${frontier - cursor}`;
    if (getSyncTier(organizationId, organizationId).min > 0) {
      console.debug(`[Catchup] Lane ${laneKey}: ${gap} → enqueued`);
      continue;
    }
    console.debug(`[Catchup] Lane ${laneKey}: ${gap} → ${await flushLaneNow(productType, organizationId)}`);
  }

  const organizationIds = Object.keys(organizations);
  for (const organizationId of organizationIds) {
    const { signals, propagation } = organizations[organizationId];

    // An unstored counter means a missed live signal: its handler runs once, without a frame.
    for (const [type, counter] of Object.entries(signals)) {
      if (counter === signalCounterOf(organizationId, type)) continue;
      setSignalCounter(organizationId, type, counter);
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
    noteRoles(getCachedMemberships() ?? []);
    console.debug(`[Catchup] First on this device: took the frontiers of ${lanes.length} lanes, ${organizationIds.length} orgs`);
    return;
  }

  invalidateChannelDetails(null, 'none');
  noteRoles(await refetchMemberships());

  // Synced-row deltas miss what happened while disconnected: an exact recount re-anchors the counts.
  emitRowsMissed({ productTypes: getRegisteredProductEntityTypes() });
}

/** With no list cached, a range fetch has nothing to write but single rows. */
const hasAnyCachedList = ({ organizationId, productType }: Lane): boolean =>
  queryClient.getQueriesData({ queryKey: getEntityQueryKeys(productType).list.org(organizationId) }).some(([, data]) => data !== undefined);
