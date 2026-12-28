// review:unreviewed

import type { CatchUpMyStreamResponse } from 'sdk';
import { appConfig, syncAwayMarginDays } from 'shared';
import { invalidateChannelDetails } from '~/modules/entities/channel-caches';
import { getCachedMemberships, refetchMemberships } from '~/modules/me/memberships-cache';
import { invalidateEmbeddingHosts, patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';
import { attachPendingPropagation, enqueueRange, flushLaneNow } from '~/query/sync/fetch-prioritizer';
import { getSyncTier } from '~/query/sync/on-screen';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { invalidateLane, noteRoles, startOver } from '~/query/sync/sync-cursor';
import { emitRowsMissed } from '~/query/sync/sync-events';
import { cursorOf, keepOrgs, type Lane, lastMoveOf, setLastMove, setSignalCounter, signalCounterOf, syncStore } from '~/query/sync/sync-store';
import { dayMs } from '~/utils/format-date';

/** Refetches the memberships and tracks their organizations: catchup declares one lane per organization and product type. */
export async function declareLanesFromMemberships(): Promise<void> {
  const memberships = await refetchMemberships();
  // Before `keepOrgs` drops an organization the user left: its cached rows are invalidated while its roles are still known.
  noteRoles(memberships);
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
    console.debug(`[Catchup] ${rebuilt ? 'The sync counters were rebuilt' : 'Away longer than tombstones live'} → synced data refetched`);
    // Stagger full-reset refetches across the widest jitter window returned by the server.
    const jitterWindowMs = Math.max(0, ...Object.values(organizations).map((organization) => organization.jitterWindow ?? 0));
    startOver(rebuilt ? Math.random() * jitterWindowMs : 0);
  }
  syncStore.setState({ generation, caughtUpAt: Date.now() });

  for (const { organizationId, productType, frontier = 0, lastMoveSeq } of lanes) {
    if (!hasEntityQueryKeys(productType)) continue;
    const lane = { organizationId, productType };
    const laneKey = `${organizationId}:${productType}`;

    const cursor = cursorOf(lane);
    // A later range moves the cursor past a missed move: only an unseen `lastMoveSeq` reveals it.
    const unseenMove = lastMoveSeq !== undefined && lastMoveSeq !== lastMoveOf(lane);
    if (unseenMove) setLastMove(lane, lastMoveSeq);
    // A lane without a cursor holds no rows a move could have left behind.
    const rowsMoved = unseenMove && cursor !== undefined;
    if (!rowsMoved && cursor !== undefined && frontier <= cursor) continue;

    // A range fetch needs a cursor and a cached list, and lists no row that moved out of reach.
    if (cursor === undefined || rowsMoved || !hasAnyCachedList(lane)) {
      invalidateLane(lane, 'active', Math.max(cursor ?? 0, frontier));
      const hint = organizations[organizationId]?.propagation?.find(({ embeddedProductType }) => embeddedProductType === productType);
      if (rowsMoved || hint?.update.length) invalidateEmbeddingHosts(productType, organizationId);
      const reason = cursor === undefined ? 'no start' : rowsMoved ? 'rows moved' : 'no cached list';
      console.debug(`[Catchup] Lane ${laneKey}: ${reason} → frontier taken, cached queries invalidated`);
      continue;
    }

    // Flush the active route organization synchronously so buffered stream changes drain onto a reconciled cache.
    enqueueRange({
      ...lane,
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

  // Records the roles of a new organization or after a full reset; a live signal may have refetched the memberships since.
  noteRoles(getCachedMemberships() ?? []);

  if (isFirstCatchup) {
    console.debug(`[Catchup] First on this device: took the frontiers of ${lanes.length} lanes, ${organizationIds.length} orgs`);
    return;
  }

  invalidateChannelDetails(null, 'none');
  // Re-anchor derived counts after missed offline deltas.
  emitRowsMissed({ productTypes: getRegisteredProductEntityTypes() });
}

const hasAnyCachedList = ({ organizationId, productType }: Lane): boolean =>
  queryClient.getQueriesData({ queryKey: getEntityQueryKeys(productType).list.org(organizationId) }).some(([, data]) => data !== undefined);
