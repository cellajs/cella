import { isReachable } from '~/query/offline/connectivity';

// A hard reload follows when the waiting worker has not taken control by then
const activateTimeout = 5000;
// One check per 30s: a failing page refuses many responses at once, and the frontend can roll out after its API
const updateCheckThrottle = 30 * 1000;
let lastUpdateCheck = 0;

const getRegistration = async () => ('serviceWorker' in navigator ? navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined);

const takeoverProbeMs = 2000;

/**
 * Whether a waiting release may take over now. A release that raised `clientCacheVersion` drops the stored queries on its
 * first boot, and offline nothing fills them again: the reload stays on this release until the API answers.
 */
const mayTakeOver = async () => navigator.onLine && (await isReachable(takeoverProbeMs));

/** Reloads the page, handing control to a waiting service worker first: a plain reload stays on the old worker's release. */
export async function reloadApp() {
  if (!(await takeOverAndReload())) window.location.reload();
}

/**
 * Hands control to a waiting service worker, which takes over on SKIP_WAITING (lib/sw.ts), and reloads the page once
 * the worker controls this tab.
 * @returns False, with no reload, when no worker waits, it may not take over now or it took no control in time.
 */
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

/** At boot of a reloaded tab, moves on to a waiting service worker's release. Resolves true when the page is reloading and should not render. */
export async function reloadOntoWaitingWorker() {
  const [navigation] = performance.getEntriesByType('navigation');
  if (!(navigation instanceof PerformanceNavigationTiming) || navigation.type !== 'reload') return false;
  // No reload without the takeover: a worker that stays waiting would otherwise repeat this on every boot.
  return takeOverAndReload();
}

/** Asks the browser for a newer service worker, at most once per throttle window; one it finds installs and waits, which raises the reload prompt. */
export async function checkForUpdate() {
  if (Date.now() - lastUpdateCheck < updateCheckThrottle) return;
  lastUpdateCheck = Date.now();
  await (await getRegistration())?.update().catch(() => {});
}
