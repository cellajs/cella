// review:reviewed by:flipvanhaaren (2026-12-12, de8bc093)

import { appConfig } from 'shared';
import { mayTakeOver, takeOverAndReload } from '~/service-worker/app-update';

// Idle threshold after the last user input or waiting-release detection.
const idleBeforeTakeoverMs = 10 * 60 * 1000;
const checkIntervalMs = 60 * 1000;
// Shared lock held by active browser tabs while a release waits; acquired exclusively for takeover.
const inUseLockName = `${appConfig.slug}-tab-in-use`;
const inputEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

// Active `blockIdleTakeover` holds.
let unsavedWork = 0;
// Epoch ms of this browser tab's last input or watch start.
let lastInputAt = 0;
// Shared lock handle; `freed` settles once released.
let inUseLock: { release: () => void; freed: Promise<void> } | null = null;
let watching = false;

/** Blocks idle takeover across browser tabs until the returned release callback runs. */
export function blockIdleTakeover(): () => void {
  unsavedWork += 1;
  return () => {
    unsavedWork -= 1;
  };
}

const isInUse = () => unsavedWork > 0 || Date.now() - lastInputAt < idleBeforeTakeoverMs;

function holdInUseLock(): void {
  if (inUseLock) return;
  let release = () => {};
  const untilReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  const freed = navigator.locks.request(inUseLockName, { mode: 'shared' }, () => untilReleased).catch(() => {});
  inUseLock = { release, freed };
}

async function freeInUseLock(): Promise<void> {
  const held = inUseLock;
  inUseLock = null;
  held?.release();
  await held?.freed;
}

// True after another browser tab triggered takeover; a plain reload moves this tab to the new release.
let takenOver = false;

// Exclusive lock succeeds only when no browser tab holds the shared in-use lock.
async function moveAlone(): Promise<void> {
  await freeInUseLock();
  await navigator.locks.request(inUseLockName, { ifAvailable: true }, async (lock) => {
    // Re-check after lock acquisition in case input arrived while waiting.
    if (!lock || isInUse()) return;
    if (await takeOverAndReload()) return;
    // Reload inside the lock so a booted tab can take over any newer waiting release.
    if (takenOver && (await mayTakeOver()) && !isInUse()) window.location.reload();
  });
}

/** Starts watching user activity for idle service worker takeover once a release is waiting. */
export function watchForIdleTakeover(): void {
  if (watching) return;
  watching = true;

  const noteInput = () => {
    lastInputAt = Date.now();
    holdInUseLock();
  };
  const moveWhenIdle = () => {
    if (isInUse()) holdInUseLock();
    else void moveAlone();
  };

  noteInput();
  for (const type of inputEvents) window.addEventListener(type, noteInput, { capture: true, passive: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    takenOver = true;
    if (!isInUse()) window.location.reload();
  });
  setInterval(moveWhenIdle, checkIntervalMs);
}
