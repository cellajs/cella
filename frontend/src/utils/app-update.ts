import { isReachable } from '~/query/offline/connectivity';

// Milliseconds the waiting worker gets to take control before the takeover gives up.
const activateTimeout = 5000;
// A failing page refuses many responses at once, and the frontend can roll out after its API.
const updateCheckThrottle = 30 * 1000;
let lastUpdateCheck = 0;

const getRegistration = async () => ('serviceWorker' in navigator ? navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined);

const takeoverProbeMs = 2000;

/** A release that raised `clientCacheVersion` drops the stored queries, and offline nothing fills them again. */
const mayTakeOver = async () => navigator.onLine && (await isReachable(takeoverProbeMs));

/** Lets a waiting service worker take over first: a plain reload stays on the old worker's release. */
export async function reloadApp() {
  if (!(await takeOverAndReload())) window.location.reload();
}

/** Returns false, without a reload, when no worker takes over. `lib/sw.ts` handles `SKIP_WAITING`. */
export async function takeOverAndReload() {
  const waiting = (await getRegistration())?.waiting;
  if (!waiting || !(await mayTakeOver())) return false;

  const tookOver = await new Promise<boolean>((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true });
    setTimeout(() => resolve(false), activateTimeout);
    waiting.postMessage({ type: 'SKIP_WAITING' });
  });
  if (tookOver) window.location.reload();
  return tookOver;
}

/** Resolves true when the page is reloading onto the waiting worker's release and should not render. */
export async function reloadOntoWaitingWorker() {
  const [navigation] = performance.getEntriesByType('navigation');
  if (!(navigation instanceof PerformanceNavigationTiming) || navigation.type !== 'reload') return false;
  // No plain reload when the takeover fails: with the worker still waiting, every boot would reload again.
  return takeOverAndReload();
}

/** A newer worker the browser finds installs and waits, which raises the reload prompt. */
export async function checkForUpdate() {
  if (Date.now() - lastUpdateCheck < updateCheckThrottle) return;
  lastUpdateCheck = Date.now();
  await (await getRegistration())?.update().catch(() => {});
}
