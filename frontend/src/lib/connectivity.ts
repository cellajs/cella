// review:reviewed by:flipvanhaaren (2026-12-16, ba33043e)

import { onlineManager } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';

/** Shallow (204): whether the network reaches the API, not whether its database is up. */
const healthUrl = `${appConfig.apiUrl}/health`;
const probeTimeoutMs = 5000;

/** A mobile PWA's radio sleeps in the background: the first fetches after resume fail at once until it reconnects. */
const probeRetries = 2;
const probeRetryDelayMs = 750;

/** Waits between re-checks, the last one repeating: an outage met on resume mostly ends within seconds. */
const recheckDelaysMs = [1000, 2000, 5000];

let probing = false;
/** When a response last showed that the network reaches the API. */
let reachableAt = 0;
let recheckTimer: ReturnType<typeof setTimeout> | null = null;
let recheckCount = 0;

/** Reports nothing to the `onlineManager`. */
export async function isReachable(timeoutMs = probeTimeoutMs): Promise<boolean> {
  try {
    const response = await fetch(healthUrl, {
      method: 'HEAD',
      // Skips the browser cache to reach the network; a CDN-cached 204 still proves the path to the edge works.
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Goes offline once every probe attempt fails, unless a response arrived while the probe ran. */
export async function reportNetworkFailure(): Promise<void> {
  if (probing || !onlineManager.isOnline()) return;
  probing = true;
  const startedAt = Date.now();
  try {
    for (let attempt = 0; attempt <= probeRetries; attempt++) {
      const attemptedAt = Date.now();
      if (await isReachable()) return;
      if (attempt === probeRetries || Date.now() - attemptedAt >= probeTimeoutMs) break;
      await sleep(probeRetryDelayMs);
    }
    if (reachableAt < startedAt) onlineManager.setOnline(false);
  } finally {
    probing = false;
  }
}

/** While the browser reports no network, an answer may predate its `offline` event and proves nothing. */
export function reportReachable(): void {
  if (!navigator.onLine) return;
  reachableAt = Date.now();
  onlineManager.setOnline(true);
}

function clearRecheck() {
  if (recheckTimer) clearTimeout(recheckTimer);
  recheckTimer = null;
}

/** No re-check while the browser reports no network: its `online` event ends that outage. */
function scheduleRecheck() {
  clearRecheck();
  if (onlineManager.isOnline() || document.hidden || !navigator.onLine) return;
  const delay = recheckDelaysMs[Math.min(recheckCount, recheckDelaysMs.length - 1)];
  recheckCount++;
  recheckTimer = setTimeout(recheckNow, delay);
}

export async function recheckNow(): Promise<boolean> {
  clearRecheck();
  const reachable = await isReachable();
  if (reachable) onlineManager.setOnline(true);
  else scheduleRecheck();
  return reachable;
}

/** Re-checks while the app is offline, and at once when the browser tab becomes visible. */
export function startConnectivity(): () => void {
  const unsubscribe = onlineManager.subscribe((online) => {
    recheckCount = 0;
    if (online) clearRecheck();
    else scheduleRecheck();
  });
  const onVisibilityChange = () => {
    if (document.hidden || onlineManager.isOnline() || !navigator.onLine) return clearRecheck();
    recheckCount = 0;
    void recheckNow();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  scheduleRecheck();

  return () => {
    unsubscribe();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    clearRecheck();
  };
}
