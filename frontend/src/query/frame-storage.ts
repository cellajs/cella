// review:unreviewed

import { parseJson } from 'shared/utils/parse-json';
import type { StateStorage } from 'zustand/middleware';
import { sharedNamePrefix } from '~/lib/embedded-context';
import type { DehydratedMutation } from '~/query/types';

// A platform's frame binds no database: the browser may be a shared one, and no sign-out ends the session.
// Its unsent work alone outlives a load, in session storage, which ends with the browser's tab.

/** Names the bound person's entries; null while nobody is, when nothing is read or written. */
let userPrefix: string | null = null;

/** Two frames on one platform page share their session storage: each keeps its queue in an entry of its own. */
const queueKey = `queue:${crypto.randomUUID()}`;

const storedKeys = (prefix: string) => Object.keys(sessionStorage).filter((key) => key.startsWith(prefix));

/** Binds the frame's person and deletes what another person's launch left in this browser tab. */
export function bindFrameUser(userId: string | null): void {
  userPrefix = userId && `${sharedNamePrefix}:${userId}:`;
  if (!userPrefix) return;
  const own = new Set(storedKeys(userPrefix));
  for (const key of storedKeys(`${sharedNamePrefix}:`)) if (!own.has(key)) sessionStorage.removeItem(key);
}

function write(name: string, value: string | null): void {
  if (!userPrefix) return;
  try {
    if (value === null) sessionStorage.removeItem(userPrefix + name);
    else sessionStorage.setItem(userPrefix + name, value);
  } catch (error) {
    // Past the browser's quota the work lives in memory alone.
    console.warn(`[FrameStorage] Could not store ${name}:`, error);
  }
}

/** Zustand storage for a per-user store that holds unsent work. */
export const frameKvStorage = (name: string): StateStorage => ({
  getItem: () => userPrefix && sessionStorage.getItem(userPrefix + name),
  setItem: (_name, value) => write(name, value),
  removeItem: () => write(name, null),
});

/** Takes the queues of the person's frames in this browser tab. A frame still open sends its writes too: their `stx` counts each once. */
export function takeFrameQueues(): DehydratedMutation[] {
  if (!userPrefix) return [];
  return storedKeys(`${userPrefix}queue:`).flatMap((key) => {
    const queue = parseJson(sessionStorage.getItem(key) ?? '');
    sessionStorage.removeItem(key);
    // Cast: `storeFrameQueue` alone writes these entries.
    return Array.isArray(queue) ? (queue as DehydratedMutation[]) : [];
  });
}

export const storeFrameQueue = (queue: DehydratedMutation[]): void => write(queueKey, queue.length ? JSON.stringify(queue) : null);
