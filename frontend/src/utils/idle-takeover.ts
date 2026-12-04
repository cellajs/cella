import { appConfig } from 'shared';
import { takeOverAndReload } from '~/utils/app-update';

/** How long a tab counts as in use after its last input, and after it learned that a release waits. */
const idleBeforeTakeover = 10 * 60 * 1000;
const checkInterval = 60 * 1000;
/** Held shared by every tab in use while a release waits, and alone by the tab that takes over. */
const inUseLockName = `${appConfig.slug}-tab-in-use`;
const inputEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

/** How many callers of `blockIdleTakeover` hold work a reload would lose. */
let unsavedWork = 0;
/** Epoch ms of this tab's last input, or of the moment it started watching. */
let lastInput = 0;
/** This tab's shared hold of the lock: its release, and the request that settles once the lock is free. */
let inUseLock: { release: () => void; freed: Promise<void> } | null = null;
/** Whether a release waits and this tab watches for its takeover. */
let watching = false;

/**
 * Keeps a waiting release from taking over by itself, in this tab and every other, until the returned function runs.
 * For work a reload would lose: an edited form (`useBeforeUnload`), a write on its way.
 */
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

/** Tells the other tabs that this one is in use. */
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

/** Takes over when no tab is in use: the lock is granted alone only while no tab holds it shared. */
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

/**
 * While a release waits: tells the other tabs when this one is in use, takes over once none is, and reloads with a
 * takeover another tab made unless this tab is in use. A tab is in use from the moment it starts watching.
 * @returns Its stop. A browser without Web Locks watches nothing: no tab could tell the others it is in use.
 */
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
