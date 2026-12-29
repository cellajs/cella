// review:unreviewed

import { parseJson } from 'shared/utils/parse-json';
import type { StateStorage } from 'zustand/middleware';
import { sharedNamePrefix } from '~/lib/embedded-context';
import type { DehydratedMutation } from '~/query/types';

// Embedded frames store only unsent work in sessionStorage (scoped per user and cleared with the browser tab).
let userPrefix: string | null = null;

// Per-frame queue key to isolate multiple embedded frames sharing sessionStorage on one page.
const queueKey = `queue:${crypto.randomUUID()}`;

const storedKeys = (prefix: string) => Object.keys(sessionStorage).filter((key) => key.startsWith(prefix));

/** Binds the active user prefix and clears sessionStorage entries from any other user. */
export function bindFrameUser(userId: string | null): void {
  userPrefix = userId && `${sharedNamePrefix}:${userId}:`;
  if (!userPrefix) return;
  const own = new Set(storedKeys(userPrefix));
  for (const key of storedKeys(`${sharedNamePrefix}:`)) if (!own.has(key)) sessionStorage.removeItem(key);
}

/** Zustand sessionStorage adapter for unsent work in embedded frames. */
export const frameKvStorage = (name: string): StateStorage => ({
  getItem: () => userPrefix && sessionStorage.getItem(userPrefix + name),
  setItem: (_name, value) => write(name, value),
  removeItem: () => write(name, null),
});

function write(name: string, value: string | null): void {
  if (!userPrefix) return;
  try {
    if (value === null) sessionStorage.removeItem(userPrefix + name);
    else sessionStorage.setItem(userPrefix + name, value);
  } catch (error) {
    // Quota exceeded: unsent work stays in memory only.
    console.warn(`[FrameStorage] Could not store ${name}:`, error);
  }
}

/** Drains all frame mutation queues for the bound user in this browser tab; the server recognizes a write that two frames replay. */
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
