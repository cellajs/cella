// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { evictYDocs, listUnsavedYDocs } from '~/modules/common/yjs/stored-docs';
import { getLocalUserDb, type LocalUserDatabase, subscribeLocalUserChange } from '~/query/local-user-db';
import { isLeader, tabCoordinatorStore } from '~/query/sync/tab-coordinator-store';

// Maximum concurrent background connections opened by `resumeYDocs`.
const resumeConcurrency = 3;

/** True when collaborative Yjs sync is enabled by config. */
export const isYjsEnabled = () => appConfig.services.yjs.enabled && !!appConfig.yjsUrl;

async function showParkedNotices(db: LocalUserDatabase) {
  try {
    const entries = await db.unsaveableYDocs.toArray();
    if (!entries.length) return;
    const { showParkedNotice } = await import('~/modules/common/yjs/parked-edits');
    await Promise.all(entries.map(showParkedNotice));
  } catch (error) {
    console.error('[yjs] Showing parked edits failed:', error);
  }
}

let resuming: Promise<void> | null = null;

// Uploads stored unsaved edits from the leader tab so closed-tab offline edits sync without reopening.
function resumeYDocs(): Promise<void> {
  if (resuming) return resuming;
  resuming = (async () => {
    const db = getLocalUserDb();
    if (!db || !isLeader() || !onlineManager.isOnline() || !isYjsEnabled()) return;
    const queue = await listUnsavedYDocs(db);
    if (queue.length === 0) return;
    const { resumeConnection } = await import('~/modules/common/yjs/connection');
    const worker = async () => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        await resumeConnection(entry).catch((error) => console.warn('[yjs-store] Resume failed', error));
      }
    };
    await Promise.all(Array.from({ length: Math.min(resumeConcurrency, queue.length) }, worker));
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}

/** Starts eviction and leader-tab resume/parked-edit notices per bound user database; returns stop cleanup. */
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
