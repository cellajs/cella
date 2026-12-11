// review status:unreviewed

import { useEffect } from 'react';
import { getLocalUserDb } from '~/query/local-user-db';
import { tabCoordinatorStore } from '~/query/sync/tab-coordinator';

async function showParkedNotices() {
  try {
    const records = (await getLocalUserDb()?.unsaveableYDocs.toArray()) ?? [];
    if (!records.length) return;
    const { showUnsaveableNotice } = await import('~/modules/common/yjs/unsaveable-notices');
    await Promise.all(records.map((record) => showUnsaveableNotice(record)));
  } catch (error) {
    console.error('[yjs] Showing parked edits failed:', error);
  }
}

/** Only the leader tab shows parked edits at boot, after the election settles: other tabs would repeat them. */
export function ParkedNoticesOnBoot() {
  useEffect(() => {
    let checked = false;
    const check = () => {
      const { isReady, isLeader } = tabCoordinatorStore.getState();
      if (!isReady || checked) return;
      checked = true;
      if (isLeader) void showParkedNotices();
    };
    const unsubscribe = tabCoordinatorStore.subscribe(check);
    check();
    return unsubscribe;
  }, []);

  return null;
}
