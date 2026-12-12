// review:flipvanhaaren status:reviewed (2026-12-12, de8bc093)

import { appConfig } from 'shared';
import { takeOverAndReload } from '~/utils/app-update';

/** How long a tab counts as in use after its last input, and after it learned that a release waits. */
const idleBeforeTakeover = 10 * 60 * 1000;
const checkInterval = 60 * 1000;
/** Held in shared mode by every tab in use while a release waits, and exclusively by the tab that takes over. */
const inUseLockName = `${appConfig.slug}-tab-in-use`;
const inputEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

/** How many `blockIdleTakeover` calls are still blocking. */
let unsavedWork = 0;
/** Epoch ms of this tab's last input, or of the moment it started watching. */
let lastInput = 0;
/** This tab's shared hold of the lock; `freed` settles once the hold has ended. */
let inUseLock: { release: () => void; freed: Promise<void> } | null = null;
let watching = false;

/** Blocks the idle takeover in every tab until the returned function runs, for work a reload would lose. */
export function blockIdleTakeover(): () => void {
  unsavedWork += 1;
  // Work that starts without input, as a write resumed after a reconnect, reaches the other tabs at once.
  if (watching) holdInUseLock();
  let blocking = true;
  return () => {
    if (blocking) unsavedWork -= 1;
    blocking = false;
  };
}

const isInUse = () => unsavedWork > 0 || Date.now() - lastInput < idleBeforeTakeover;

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

/** The exclusive lock is granted only while no tab holds it shared, i.e. while no tab is in use. */
async function takeOverWhenIdle(): Promise<void> {
  if (isInUse()) {
    holdInUseLock();
    return;
  }
  await freeInUseLock();
  await navigator.locks.request(inUseLockName, { ifAvailable: true }, async (lock) => {
    // Input may have come while the lock was asked for.
    if (lock && !isInUse()) await takeOverAndReload();
  });
}

/** Call while a release waits; without Web Locks this is a no-op: no tab could tell the others it is in use. */
export function watchForIdleTakeover(): () => void {
  if (!('locks' in navigator)) return () => {};

  const noteInput = () => {
    lastInput = Date.now();
    holdInUseLock();
  };
  const followTakeover = () => {
    if (!isInUse()) window.location.reload();
  };

  watching = true;
  noteInput();
  for (const type of inputEvents) window.addEventListener(type, noteInput, { capture: true, passive: true });
  navigator.serviceWorker.addEventListener('controllerchange', followTakeover);
  const timer = setInterval(() => void takeOverWhenIdle(), checkInterval);

  return () => {
    watching = false;
    clearInterval(timer);
    for (const type of inputEvents) window.removeEventListener(type, noteInput, { capture: true });
    navigator.serviceWorker.removeEventListener('controllerchange', followTakeover);
    void freeInUseLock();
  };
}
