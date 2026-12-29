// review:unreviewed

import { useEffect } from 'react';
import { zCatchUpMyStreamResponse, zStreamChange, zStreamSignal } from 'sdk/zod.gen';
import { z } from 'zod';
import { isEmbedded, sharedNamePrefix } from '~/lib/embedded-context';
import { type SyncHealth, syncHealthSchema } from '~/query/lists/sync-stale-state';
import { tabCoordinatorStore } from '~/query/sync/tab-coordinator-store';

const channelName = `${sharedNamePrefix}-tab-sync`;
const leaderLockName = `${sharedNamePrefix}-tab-leader`;
// An embedded document leads itself: another frame in its partition may hold another person's session.
const hasWebLocks = !isEmbedded && typeof navigator !== 'undefined' && 'locks' in navigator;
const hasBroadcastChannel = !isEmbedded && typeof BroadcastChannel !== 'undefined';

const leaderMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('stream-change'), change: zStreamChange }),
  z.object({ type: z.literal('stream-signal'), signal: zStreamSignal }),
  z.object({ type: z.literal('catchup'), response: zCatchUpMyStreamResponse }),
  z.object({ type: z.literal('sync-health'), health: syncHealthSchema }),
]);
export type LeaderMessage = z.infer<typeof leaderMessageSchema>;

// `tab-announcement` is broadcast on boot: the leader replies with the health of its stream.
const broadcastMessageSchema = z.discriminatedUnion('type', [leaderMessageSchema, z.object({ type: z.literal('tab-announcement') })]);
type BroadcastMessage = z.infer<typeof broadcastMessageSchema>;

let broadcastChannel: BroadcastChannel | null = null;
let lockController: AbortController | null = null;
let leaderMessageHandler: ((message: LeaderMessage) => void) | null = null;
// Cached leader health replayed to newly opened follower tabs; cleared when following another leader.
let lastSyncHealth: SyncHealth | null = null;
let initPromise: Promise<void> | null = null;

const untilAborted = (signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

export function TabCoordinator() {
  useEffect(() => {
    initTabCoordinator().catch((error) => console.error('[TabCoordinator] Init failed:', error));
  }, []);

  return null;
}

/** Idempotent: initializes BroadcastChannel and resolves once leader election completes. */
export async function initTabCoordinator(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const store = tabCoordinatorStore.getState();

    if (hasBroadcastChannel && !broadcastChannel) {
      broadcastChannel = new BroadcastChannel(channelName);
      broadcastChannel.onmessage = handleBroadcastMessage;
      console.debug('[TabCoordinator] BroadcastChannel initialized');
      // Announce cache version so peers detect skew and the leader replies with sync health.
      broadcastChannel.postMessage({ type: 'tab-announcement' } satisfies BroadcastMessage);
    }

    if (hasWebLocks) {
      await attemptLeaderElection();
    } else {
      console.debug('[TabCoordinator] Web Locks not available, assuming leader role');
      store.setIsLeader(true);
      store.setIsReady(true);
    }
  })();

  return initPromise;
}

function handleBroadcastMessage(event: MessageEvent<unknown>): void {
  const store = tabCoordinatorStore.getState();
  const { data: message, error: parseError } = broadcastMessageSchema.safeParse(event.data);
  // A tab on a newer release can post a message this one cannot parse, such as an unknown product type.
  if (!message) {
    console.debug('[TabCoordinator] Failed to parse message:', parseError);
    return;
  }

  if (message.type === 'tab-announcement') {
    // Reply with current stream health for newly opened tabs.
    if (store.isLeader && lastSyncHealth) broadcastChannel?.postMessage({ type: 'sync-health', health: lastSyncHealth } satisfies BroadcastMessage);
    return;
  }

  // Leaders process their own stream and catchup responses directly.
  if (store.isLeader) return;
  if (message.type === 'sync-health') lastSyncHealth = null;
  // Isolate handler errors from the BroadcastChannel event loop.
  try {
    leaderMessageHandler?.(message);
  } catch (error) {
    console.error(`[TabCoordinator] ${message.type} handler failed:`, error);
  }
}

function attemptLeaderElection(): Promise<void> {
  const store = tabCoordinatorStore.getState();
  // Aborting releases the lock (`ifAvailable` cannot take a signal; the callback awaits abort).
  lockController = new AbortController();
  const { signal } = lockController;

  return new Promise<void>((resolveElection) => {
    // `ifAvailable` determines leadership immediately without blocking.
    navigator.locks
      .request(leaderLockName, { ifAvailable: true }, async (lock) => {
        if (lock) {
          console.debug('[TabCoordinator] Acquired leader lock');
          store.setIsLeader(true);
          store.setIsReady(true);
          resolveElection();

          // Hold the lock open until leadership is released or the browser tab closes.
          await untilAborted(signal);
          return;
        }

        console.debug('[TabCoordinator] Another tab is leader, becoming follower');
        store.setIsLeader(false);
        store.setIsReady(true);
        resolveElection();

        waitForLeadership(signal);
      })
      .catch((error) => {
        console.debug('[TabCoordinator] Leader election error:', error);
        // Assume leader on Web Locks error so this tab still opens a stream.
        store.setIsLeader(true);
        store.setIsReady(true);
        resolveElection();
      });
  });
}

function waitForLeadership(signal: AbortSignal): void {
  const store = tabCoordinatorStore.getState();

  navigator.locks
    .request(leaderLockName, { signal }, async () => {
      console.debug('[TabCoordinator] Promoted to leader');
      store.setIsLeader(true);

      // Hold the lock open until leadership is released.
      await untilAborted(signal);
    })
    .catch((error) => {
      if (error instanceof DOMException && error.name === 'AbortError') console.debug('[TabCoordinator] Leadership wait aborted');
      else console.debug('[TabCoordinator] Leadership wait error:', error);
    });
}

/** Releases leader lock when exiting the authenticated app so followers do not starve. */
export function releaseTabLeadership(): void {
  const store = tabCoordinatorStore.getState();

  lockController?.abort();
  lockController = null;
  initPromise = null;

  store.setIsLeader(false);
  store.setIsReady(false);
}

/** Registers the follower callback for messages broadcast by the leader tab. */
export function onLeaderMessage(handler: (message: LeaderMessage) => void): void {
  leaderMessageHandler = handler;
}

export function postToFollowers(message: LeaderMessage): void {
  if (message.type === 'sync-health') {
    const { health } = message;
    if (lastSyncHealth?.streamHealthy === health.streamHealthy && lastSyncHealth.cdcAway === health.cdcAway) return;
    lastSyncHealth = health;
  }
  broadcastChannel?.postMessage(message);
}
