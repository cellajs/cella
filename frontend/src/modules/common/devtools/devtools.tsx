// review:unreviewed

import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools';
import { useEffect } from 'react';
import { devtoolsStore, useDevtoolsStore } from '~/modules/common/devtools/devtools-store';
import { SyncDevtools } from '~/modules/common/devtools/sync-devtools';
import { queryClient } from '~/query/query-client';
import { router } from '~/routes/router';

/** Imported on demand so react-scan and its bundled Preact stay out of the eager chunk graph. */
const runScan = async (enabled: boolean) => {
  const { scan } = await import('react-scan');
  scan({ showToolbar: enabled, enabled });
};

export function toggleReactScan() {
  const { reactScan, setReactScan } = devtoolsStore.getState();
  setReactScan(!reactScan);
  void runScan(!reactScan);
}

export function toggleSyncDevtools() {
  const { syncDevtoolsOpen, setSyncDevtoolsOpen } = devtoolsStore.getState();
  setSyncDevtoolsOpen(!syncDevtoolsOpen);
}

/** Mounted at the root: inside a sheet, the drawer's transform would contain the fixed-position panels. */
export function Devtools() {
  const syncDevtoolsOpen = useDevtoolsStore((state) => state.syncDevtoolsOpen);

  useEffect(() => {
    if (devtoolsStore.getState().reactScan) void runScan(true);
  }, []);

  return (
    <>
      <TanStackRouterDevtools router={router} />
      <ReactQueryDevtools client={queryClient} />
      {syncDevtoolsOpen && <SyncDevtools onClose={() => devtoolsStore.getState().setSyncDevtoolsOpen(false)} />}
    </>
  );
}
