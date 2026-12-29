// review:unreviewed

import type { CatchUpMyStreamResponse } from 'sdk';
import { appConfig, syncAwayMarginDays } from 'shared';
import { invalidateChannelDetails } from '~/modules/entities/channel-caches';
import { getCachedMemberships, refetchMemberships } from '~/modules/me/memberships-cache';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';
import { enqueueRange } from '~/query/sync/fetch-prioritizer';
import { backgroundTierMs } from '~/query/sync/on-screen';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { invalidateLane, noteRoles, startOver } from '~/query/sync/sync-cursor';
import { emitRowsMissed } from '~/query/sync/sync-events';
import {
  cursorOf,
  generationOf,
  keepOrgs,
  type Lane,
  lastMoveOf,
  setGeneration,
  setLastMove,
  setSignalCounter,
  signalCounterOf,
  syncStore,
} from '~/query/sync/sync-store';
import { dayMs } from '~/utils/format-date';
import { pause } from '~/utils/waits';

/** Refetches the memberships and tracks their organizations: catchup declares one lane per organization and product type. */
export async function declareLanesFromMemberships(): Promise<void> {
  const memberships = await refetchMemberships();
  // Before `keepOrgs` drops an organization the user left: its cached rows are invalidated while its roles are still known.
  noteRoles(memberships);
  keepOrgs(new Set(memberships.map((membership) => membership.organizationId)));
}

/** The organizations whose sync counters were rebuilt since this client's last catchup: its cursors in them no longer apply. */
const rebuiltIdsOf = (organizations: CatchUpMyStreamResponse['organizations']): string[] =>
  Object.entries(organizations).flatMap(([organizationId, { generation }]) => {
    const known = generationOf(organizationId);
    return known !== undefined && known !== generation ? [organizationId] : [];
  });

/**
 * Initializes lane cursors or queues the changes between each lane's cursor and the server frontier.
 * @throws The reason of `signal` when it aborts the wait before a full reset.
 */
export async function handleStreamCatchup(response: CatchUpMyStreamResponse, signal?: AbortSignal): Promise<void> {
  const { organizations, lanes } = response;
  const announcedIds = rebuiltIdsOf(organizations);
  if (announcedIds.length > 0) {
    // Every client of a rebuilt organization hears of it at once: each resets at its own moment of the widest jitter window.
    const jitterWindowMs = Math.max(...announcedIds.map((organizationId) => organizations[organizationId].jitterWindow));
    await pause(Math.random() * Math.min(jitterWindowMs, backgroundTierMs.max), signal);
  }
  // Read after the wait: another catchup of this browser tab may have reset the store meanwhile.
  const held = syncStore.getState();
  // First catchup records frontiers only; route loaders just fetched fresh data.
  const isFirstCatchup = held.caughtUpAt === null;

  // Trigger full reset if disconnected longer than tombstone retention (minus safety margin).
  const away = held.caughtUpAt !== null && Date.now() - held.caughtUpAt > (appConfig.retention.deletedDays - syncAwayMarginDays) * dayMs;
  const resetIds = away ? Object.keys(held.orgs) : rebuiltIdsOf(organizations);
  if (resetIds.length > 0) {
    const reason = away ? 'Away longer than tombstones live' : 'The sync counters were rebuilt';
    console.debug(`[Catchup] ${reason} → synced data of ${resetIds.length} orgs refetched`);
    startOver(resetIds, lanes);
  }
  for (const [organizationId, { generation }] of Object.entries(organizations)) setGeneration(organizationId, generation);
  syncStore.setState({ caughtUpAt: Date.now() });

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
      const reason = cursor === undefined ? 'no start' : rowsMoved ? 'rows moved' : 'no cached list';
      console.debug(`[Catchup] Lane ${laneKey}: ${reason} → frontier taken, cached queries invalidated`);
      continue;
    }

    enqueueRange({
      ...lane,
      path: organizationId,
      afterSeq: cursor,
      untilSeq: frontier,
      hasCreates: false,
      jitterWindow: organizations[organizationId]?.jitterWindow,
    });

    console.debug(`[Catchup] Lane ${laneKey}: gap=${frontier - cursor} → enqueued`);
  }

  const organizationIds = Object.keys(organizations);
  for (const organizationId of organizationIds) {
    // A durable signal counter that changed since the last catchup runs its handler once in missed mode.
    for (const [type, counter] of Object.entries(organizations[organizationId].signals)) {
      if (counter === signalCounterOf(organizationId, type)) continue;
      setSignalCounter(organizationId, type, counter);
      // Every client that was away runs the handler: the organization's window spreads what it reads.
      const { jitterWindow } = organizations[organizationId];
      if (!isFirstCatchup) handleStreamSignal({ type, organizationId, subjectId: null, ...(jitterWindow && { jitterWindow }) }, true);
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
