// review status:unreviewed

import { appConfig } from 'shared';
import { z } from 'zod';
import { isEmbedded } from '~/lib/embedded-context';
import { memoryBoot } from '~/lib/memory-boot';
import { isReachable } from '~/query/connectivity';

/** Whether this page registers the service worker: the dev server serves none, and an embedded page or a memory boot shows no prompt. */
export const registersWorker = (): boolean => appConfig.has.pwa && !import.meta.env.DEV && !isEmbedded && !memoryBoot;

/** Whether this page hears of a newer release and can move to it: a service worker controls it, whose successor raises the reload prompt. */
export const takesUpdates = (): boolean => registersWorker() && 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;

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

/** A page opened with this search param takes over first, as a reload does: the reload prompt's link carries it. */
export const takeOverSearchParam = 'update';

/** Returns false, without a reload, when no worker takes over. `lib/sw.ts` handles `SKIP_WAITING`. */
export async function takeOverAndReload() {
  const waiting = (await getRegistration())?.waiting;
  if (!waiting || !(await mayTakeOver())) return false;

  const tookOver = await new Promise<boolean>((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true });
    setTimeout(() => resolve(false), activateTimeout);
    waiting.postMessage({ type: 'SKIP_WAITING' });
  });
  if (tookOver) reloadWithoutTakeOverParam();
  return tookOver;
}

/** The next boot finds no marker and renders. */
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
  // No plain reload when the takeover fails: with the worker still waiting, every boot would reload again.
  return takeOverAndReload();
}

const releasesSchema = z.array(z.object({ version: z.string(), date: z.iso.date() }));

/** The release headings of the changelog the docs page imports, newest first (`vite/changelog-releases.ts`). */
export type Releases = z.infer<typeof releasesSchema>;

/** A waiting worker's version, newer than this page's, and the day the release after this page's came out. */
export type WaitingRelease = { version: string; behindSince: Date };

// A rollback's worker can lack the `GET_RELEASES` handler and never answers.
const releasesReplyTimeout = 1000;

/**
 * Asks the waiting worker which releases it brings.
 * @returns undefined when no worker waits or answers, answers in a shape a later release chose, or brings no release
 * newer than this page's, as a build of main or a rollback.
 */
export async function readWaitingRelease(): Promise<WaitingRelease | undefined> {
  const waiting = (await getRegistration())?.waiting;
  if (!waiting) return undefined;

  const reply = await new Promise<unknown>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve(undefined), releasesReplyTimeout);
    waiting.postMessage({ type: 'GET_RELEASES' }, [channel.port2]);
  });
  const parsed = releasesSchema.safeParse(reply);
  if (!parsed.success) return undefined;

  const releases = parsed.data;
  const index = releases.findIndex((release) => release.version === __PKG_VERSION__);
  if (index < 1) return undefined;
  // A date-time without an offset parses as local time: the day reads the same in every timezone.
  return { version: releases[0].version, behindSince: new Date(`${releases[index - 1].date}T00:00`) };
}

/** A newer worker the browser finds installs and waits, which raises the reload prompt. */
export async function checkForUpdate() {
  if (Date.now() - lastUpdateCheck < updateCheckThrottle) return;
  lastUpdateCheck = Date.now();
  await (await getRegistration())?.update().catch(() => {});
}
