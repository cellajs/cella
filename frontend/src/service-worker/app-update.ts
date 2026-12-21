// review:reviewed by:flipvanhaaren (2026-12-12, 975d7703)

import { appConfig } from 'shared';
import { z } from 'zod';
import { isReachable } from '~/lib/connectivity';
import { isEmbedded } from '~/lib/embedded-context';
import { memoryBoot } from '~/lib/memory-boot';
import { swMessage } from '~/service-worker/sw-messages';

/** Whether this page registers the service worker: the dev server serves none, and an embedded page loses its token on a reload. */
export const registersWorker = (): boolean => appConfig.has.pwa && !import.meta.env.DEV && !isEmbedded && !memoryBoot;

/** Whether this page receives update prompts from an active controlling service worker. */
export const takesUpdates = (): boolean => registersWorker() && 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;

// Timeout for the waiting worker to take control before aborting takeover.
const activateTimeoutMs = 5000;
// Minimum interval between update checks triggered by API release mismatches.
const updateCheckThrottleMs = 30 * 1000;
let lastUpdateCheckAt = 0;

const getRegistration = async () => ('serviceWorker' in navigator ? navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined);

const takeoverProbeMs = 2000;

/** Takeover requires connectivity: a `clientCacheVersion` bump clears stored queries that offline mode cannot refill. */
export const mayTakeOver = async () => navigator.onLine && (await isReachable(takeoverProbeMs));

/** Activates a waiting service worker before reloading so the page moves off the old release. */
export async function reloadApp() {
  if (!(await takeOverAndReload())) window.location.reload();
}

/** Query parameter set by the reload prompt to trigger takeover on boot. */
export const takeOverSearchParam = 'update';

/** Returns false without reloading when no waiting worker takes over. */
export async function takeOverAndReload() {
  const waiting = (await getRegistration())?.waiting;
  if (!waiting || !(await mayTakeOver())) return false;

  const tookOver = await new Promise<boolean>((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true });
    setTimeout(() => resolve(false), activateTimeoutMs);
    waiting.postMessage({ type: swMessage.skipWaiting });
  });
  if (tookOver) reloadWithoutTakeOverParam();
  return tookOver;
}

function reloadWithoutTakeOverParam() {
  const url = new URL(window.location.href);
  if (url.searchParams.has(takeOverSearchParam)) {
    url.searchParams.delete(takeOverSearchParam);
    window.location.replace(url);
  } else window.location.reload();
}

/** Resolves true when the page is reloading onto the waiting worker's release and should not render. */
export async function reloadOntoWaitingWorker() {
  const [navigation] = performance.getEntriesByType('navigation');
  const reloaded = navigation instanceof PerformanceNavigationTiming && navigation.type === 'reload';
  if (!reloaded && !new URLSearchParams(window.location.search).has(takeOverSearchParam)) return false;
  // Skip plain reload on failure: a still-waiting worker would cause a reload loop.
  return takeOverAndReload();
}

const releasesSchema = z.array(z.object({ version: z.string(), releasedAt: z.iso.datetime({ local: true }) }));

/** Changelog releases newest first (`vite/changelog-releases.ts`). */
export type Releases = z.infer<typeof releasesSchema>;

/** Waiting worker version newer than this page and the release date of the first newer version. */
export interface WaitingRelease {
  version: string;
  behindSince: Date;
}

// A rolled-back worker may lack the `swMessage.getReleases` handler and never respond.
const releasesReplyTimeoutMs = 1000;

/**
 * Queries the waiting worker for its release list.
 * @returns undefined when no worker waits or responds, the response shape is unrecognized, or no newer release exists.
 */
export async function readWaitingRelease(): Promise<WaitingRelease | undefined> {
  const waiting = (await getRegistration())?.waiting;
  if (!waiting) return undefined;

  const reply = await new Promise<unknown>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve(undefined), releasesReplyTimeoutMs);
    waiting.postMessage({ type: swMessage.getReleases }, [channel.port2]);
  });
  const parsed = releasesSchema.safeParse(reply);
  if (!parsed.success) return undefined;

  const releases = parsed.data;
  const index = releases.findIndex((release) => release.version === __PKG_VERSION__);
  if (index < 1) return undefined;
  return { version: releases[0].version, behindSince: new Date(releases[index - 1].releasedAt) };
}

/** Triggers a throttled service worker update check. */
export async function checkForUpdate() {
  if (Date.now() - lastUpdateCheckAt < updateCheckThrottleMs) return;
  lastUpdateCheckAt = Date.now();
  await (await getRegistration())?.update().catch(() => {});
}

/** Triggers an update check when an API response reports a different release version. */
export function noteApiRelease(release: string | null): void {
  if (release && release !== __APP_VERSION__) void checkForUpdate();
}

let staleRelease = false;

/** True once a newer release is detected in another browser tab or persisted store; blocks cache writes. */
export const isReleaseStale = (): boolean => staleRelease;

/** Marks this release stale and checks for an updated service worker. */
export function setReleaseStale(): void {
  if (staleRelease) return;
  staleRelease = true;
  void checkForUpdate();
}

/** Test-only: clears the sticky stale flag between tests. */
export function resetReleaseStale(): void {
  staleRelease = false;
}
