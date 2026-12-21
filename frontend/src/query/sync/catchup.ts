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

/** Syncs tracked organizations with cached memberships so catchup declares one lane per org and product type. */
export function declareLanesFromMemberships(): void {
  const memberships = getCachedMemberships();
  if (!memberships) return;

  keepOrgs(new Set(memberships.map((membership) => membership.organizationId)));
}

/** Initializes lane cursors or fetches changes between each lane's cursor and the server frontier. */
export async function handleStreamCatchup(response: CatchUpMyStreamResponse): Promise<void> {
  const { organizations, lanes, generation } = response;
  const held = syncStore.getState();
  // First catchup records frontiers only; route loaders just fetched fresh data.
  const isFirstCatchup = held.caughtUpAt === null;

  const rebuilt = held.generation !== null && held.generation !== generation;
  // Trigger full reset if disconnected longer than tombstone retention (minus safety margin).
  const away = held.caughtUpAt !== null && Date.now() - held.caughtUpAt > (appConfig.retention.deletedDays - syncAwayMarginDays) * dayMs;
  if (rebuilt || away) {
    console.debug(`[Catchup] ${rebuilt ? 'The books were rebuilt' : 'Away longer than tombstones live'} → synced data refetched`);
    // Stagger full-reset refetches across the widest jitter window returned by the server.
    const jitterWindowMs = Math.max(0, ...Object.values(organizations).map((organization) => organization.jitterWindow ?? 0));
    startOver(rebuilt ? Math.random() * jitterWindowMs : 0);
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
      // Readable but without a complete seq frontier: refetch active lists and invalidate others.
      invalidateLane(lane, 'active', hint && Math.max(cursorOf(lane) ?? 0, hint.untilSeq));
      if (hint?.update.length) invalidateEmbeddingHosts(productType, organizationId);
      console.debug(`[Catchup] Lane ${laneKey}: opaque → staleness fallback`);
      continue;
    }

    const cursor = cursorOf(lane);
    if (cursor !== undefined && frontier <= cursor) continue;

    // Without a cursor or any cached list, record the frontier and invalidate active queries.
    if (cursor === undefined || !hasAnyCachedList(lane)) {
      invalidateLane(lane, 'active', frontier);
      console.debug(
        `[Catchup] Lane ${laneKey}: ${cursor === undefined ? 'no start' : 'no cached list'} → frontier taken, cached queries invalidated`,
      );
      continue;
    }

    // Flush the active route organization synchronously so buffered stream changes drain onto a reconciled cache.
    enqueueRange({
      ...lane,
      tenantId: getTenantIdForOrg(organizationId),
      path: organizationId,
      afterSeq: cursor,
      untilSeq: frontier,
      hasCreates: false,
      jitterWindow: organizations[organizationId]?.jitterWindow,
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

    // Unseen durable signal counters run their handler once in missed mode.
    for (const [type, counter] of Object.entries(signals)) {
      if (counter === signalCounterOf(organizationId, type)) continue;
      setSignalCounter(organizationId, type, counter);
      if (!isFirstCatchup) handleStreamSignal({ type, organizationId, subjectId: null }, true);
    }

    // Attach propagation hints to pending range fetches so host patches run after embedded rows arrive.
    if (!isFirstCatchup && propagation?.length) {
      for (const hint of propagation) {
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

  // Re-anchor derived counts after missed offline deltas.
  emitRowsMissed({ productTypes: getRegisteredProductEntityTypes() });
}

const hasAnyCachedList = ({ organizationId, productType }: Lane): boolean =>
  queryClient.getQueriesData({ queryKey: getEntityQueryKeys(productType).list.org(organizationId) }).some(([, data]) => data !== undefined);
