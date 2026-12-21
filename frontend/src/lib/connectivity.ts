// review:reviewed by:flipvanhaaren (2026-12-16, ba33043e)

import { onlineManager } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';

// Shallow 204 health endpoint verifying network reachability to the API.
const healthUrl = `${appConfig.apiUrl}/health`;
const probeTimeoutMs = 5000;

// Short probe retries absorb waking mobile PWA radios after background resume.
const probeRetries = 2;
const probeRetryDelayMs = 750;

// Escalating backoff between offline rechecks (repeats final interval).
const recheckDelaysMs = [1000, 2000, 5000];

let probing = false;
let reachableAt = 0;
let recheckTimer: ReturnType<typeof setTimeout> | null = null;
let recheckCount = 0;

/** Probes `/health` without updating `onlineManager`. */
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

/** Marks the app online; ignored when `navigator.onLine` is false so late responses do not override an offline event. */
export function reportReachable(): void {
  if (!navigator.onLine) return;
  reachableAt = Date.now();
  onlineManager.setOnline(true);
}

function clearRecheck() {
  if (recheckTimer) clearTimeout(recheckTimer);
  recheckTimer = null;
}

// Skip polling while the browser reports offline; its `online` event ends the outage.
function scheduleRecheck() {
  clearRecheck();
  if (onlineManager.isOnline() || document.hidden || !navigator.onLine) return;
  const delay = recheckDelaysMs[Math.min(recheckCount, recheckDelaysMs.length - 1)];
  recheckCount++;
  recheckTimer = setTimeout(recheckNow, delay);
}

export async function recheckNow(): Promise<void> {
  clearRecheck();
  if (await isReachable()) onlineManager.setOnline(true);
  else scheduleRecheck();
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
