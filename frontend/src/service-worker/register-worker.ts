// review:reviewed by:flipvanhaaren (2026-12-16, fa17f66e)

import { getSerwist } from 'virtual:serwist';
import { onlineManager } from '@tanstack/react-query';
import { checkForUpdate, readWaitingRelease, registersWorker } from '~/service-worker/app-update';
import { watchForIdleTakeover } from '~/service-worker/idle-takeover';
import { waitingUpdateStore } from '~/service-worker/waiting-update-store';

const updateIntervalMs = 15 * 60 * 1000;

const checkWhileVisible = () => {
  if (document.visibilityState === 'visible') void checkForUpdate();
};

/** Registers the service worker, looks for a newer one as long as the page lives, and stores the update that waits. */
export async function registerWorker() {
  if (!registersWorker()) return;

  const serwist = await getSerwist();
  if (!serwist) return;
  serwist.addEventListener('waiting', () => {
    watchForIdleTakeover();
    void readWaitingRelease().then((release) => waitingUpdateStore.getState().setUpdate({ release }));
  });
  const registration = await serwist.register().catch((error: unknown) => console.info('SW registration error', error));
  if (!registration) return;
  console.debug('[ServiceWorker] Registered');

  setInterval(() => void checkForUpdate(), updateIntervalMs);
  document.addEventListener('visibilitychange', checkWhileVisible);
  onlineManager.subscribe((online) => {
    if (online) checkWhileVisible();
  });
}
