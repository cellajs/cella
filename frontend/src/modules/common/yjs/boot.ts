// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { evictYDocs, listUnsavedYDocs } from '~/modules/common/yjs/stored-docs';
import { getLocalUserDb, type LocalUserDatabase, subscribeLocalUserChange } from '~/query/local-user-db';
import { isLeader, tabCoordinatorStore } from '~/query/sync/tab-coordinator-store';

/** How many background connections `resumeYDocs` opens at a time. */
const resumeConcurrency = 3;

/** Whether descriptions save through the Yjs relay: one save mode for every type, fixed by config. */
export const isYjsEnabled = () => appConfig.services.yjs.enabled && !!appConfig.yjsUrl;

async function showParkedNotices(db: LocalUserDatabase) {
  try {
    const records = await db.unsaveableYDocs.toArray();
    if (!records.length) return;
    const { showParkedNotice } = await import('~/modules/common/yjs/parked-edits');
    await Promise.all(records.map(showParkedNotice));
  } catch (error) {
    console.error('[yjs] Showing parked edits failed:', error);
  }
}

let resuming: Promise<void> | null = null;

/** Uploads stored unsaved edits from the leader tab: a closed tab's offline edits otherwise wait for a reopen. */
function resumeYDocs(): Promise<void> {
  if (resuming) return resuming;
  resuming = (async () => {
    const db = getLocalUserDb();
    if (!db || !isLeader() || !onlineManager.isOnline() || !isYjsEnabled()) return;
    const queue = await listUnsavedYDocs(db);
    if (queue.length === 0) return;
    const { resumeConnection } = await import('~/modules/common/yjs/connection');
    const worker = async () => {
      for (let record = queue.shift(); record; record = queue.shift()) {
        await resumeConnection(record).catch((error) => console.warn('[yjs-store] Resume failed', error));
      }
    };
    await Promise.all(Array.from({ length: Math.min(resumeConcurrency, queue.length) }, worker));
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}

/**
 * On each bound user's database, every tab evicts and the leader tab resumes unsaved documents; returns the stop.
 * Parked notices show once per bound user, in the tab that leads once the election settles: other tabs would repeat them.
 */
export function startYjs(): () => void {
  let noticed: LocalUserDatabase | null = null;
  const noticeParked = () => {
    const db = getLocalUserDb();
    const { isReady, isLeader } = tabCoordinatorStore.getState();
    if (!db || !isReady || noticed === db) return;
    noticed = db;
    if (isLeader) void showParkedNotices(db);
  };
  const evictAndResume = () => {
    if (!getLocalUserDb()) return;
    void evictYDocs().catch((error) => console.warn('[yjs-store] Eviction failed', error));
    void resumeYDocs();
    noticeParked();
  };
  const stops = [
    subscribeLocalUserChange((userId) => {
      if (userId) evictAndResume();
    }),
    tabCoordinatorStore.subscribe((state, prev) => {
      if (state.isLeader && !prev.isLeader) void resumeYDocs();
      noticeParked();
    }),
    onlineManager.subscribe((isOnline) => {
      if (isOnline) void resumeYDocs();
    }),
  ];
  evictAndResume();
  return () => {
    for (const stop of stops) stop();
  };
}
