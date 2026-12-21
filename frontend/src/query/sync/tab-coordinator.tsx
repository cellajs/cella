// review:unreviewed

import { useEffect } from 'react';
import type { CatchUpMyStreamResponse, StreamChange, StreamSignal } from 'sdk';
import { appConfig } from 'shared';
import { isEmbedded, sharedNamePrefix } from '~/lib/embedded-context';
import type { SyncHealth } from '~/query/lists/sync-stale-state';
import { tabCoordinatorStore } from '~/query/sync/tab-coordinator-store';
import { setReleaseStale } from '~/service-worker/app-update';

const channelName = `${sharedNamePrefix}-tab-sync`;
const leaderLockName = `${sharedNamePrefix}-tab-leader`;
// An embedded document leads itself: another frame in its partition may hold another person's session.
const hasWebLocks = !isEmbedded && typeof navigator !== 'undefined' && 'locks' in navigator;
const hasBroadcastChannel = !isEmbedded && typeof BroadcastChannel !== 'undefined';

export type LeaderMessage =
  | { type: 'stream-change'; change: StreamChange }
  | { type: 'stream-signal'; signal: StreamSignal }
  | { type: 'catchup'; response: CatchUpMyStreamResponse }
  | { type: 'sync-health'; health: SyncHealth };

// Broadcast on boot (and re-sent to older tabs) to detect cache version skew across releases.
interface TabAnnouncement {
  type: 'tab-announcement';
  cacheVersion: number;
}

type BroadcastMessage = LeaderMessage | TabAnnouncement;

const announcement: TabAnnouncement = { type: 'tab-announcement', cacheVersion: appConfig.clientCacheVersion };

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
      broadcastChannel.postMessage(announcement);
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

/** Releases leader lock when exiting the authenticated app so followers do not starve. */
export function releaseTabLeadership(): void {
  const store = tabCoordinatorStore.getState();

  lockController?.abort();
  lockController = null;
  initPromise = null;

  store.setIsLeader(false);
  store.setIsReady(false);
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

function handleBroadcastMessage(event: MessageEvent<BroadcastMessage>): void {
  const store = tabCoordinatorStore.getState();
  const message = event.data;

  if (message.type === 'tab-announcement') {
    const { cacheVersion } = message;
    if (cacheVersion > appConfig.clientCacheVersion) {
      // Newer release detected in another browser tab: mark stale and check for updates.
      setReleaseStale();
    } else if (cacheVersion < appConfig.clientCacheVersion) {
      // Re-announce so the older browser tab detects version skew.
      broadcastChannel?.postMessage(announcement);
    }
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

export function TabCoordinator() {
  useEffect(() => {
    initTabCoordinator().catch((error) => console.error('[TabCoordinator] Init failed:', error));
  }, []);

  return null;
}
