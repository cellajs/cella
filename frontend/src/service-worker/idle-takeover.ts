// review:reviewed by:flipvanhaaren (2026-12-12, de8bc093)

import { appConfig } from 'shared';
import { mayTakeOver, takeOverAndReload } from '~/service-worker/app-update';

/** How long a browser tab counts as in use after its last input, and after it learned that a release waits. */
const idleBeforeTakeoverMs = 10 * 60 * 1000;
const checkIntervalMs = 60 * 1000;
/** Held in shared mode by every browser tab in use while a release waits, and exclusively by the tab that takes over. */
const inUseLockName = `${appConfig.slug}-tab-in-use`;
const inputEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

/** How many `blockIdleTakeover` calls are still blocking. */
let unsavedWork = 0;
/** Epoch ms of this browser tab's last input, or of the moment it started watching. */
let lastInputAt = 0;
/** This browser tab's shared hold of the lock; `freed` settles once the hold has ended. */
let inUseLock: { release: () => void; freed: Promise<void> } | null = null;
let watching = false;

/** Blocks the idle takeover in every browser tab until the returned function runs, for work a reload would lose. */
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

/** Set by a takeover in any browser tab: no worker waits any more, and a plain reload moves this page to the release. */
let takenOver = false;

/** The exclusive lock is granted only while no browser tab holds it shared, i.e. while no tab is in use. */
async function moveAlone(): Promise<void> {
  await freeInUseLock();
  await navigator.locks.request(inUseLockName, { ifAvailable: true }, async (lock) => {
    // Input may have come while the lock was asked for.
    if (!lock || isInUse()) return;
    if (await takeOverAndReload()) return;
    // Under the lock too: a reloaded page takes over a still newer release as it boots.
    if (takenOver && (await mayTakeOver()) && !isInUse()) window.location.reload();
  });
}

/** Call once a release waits. */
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
