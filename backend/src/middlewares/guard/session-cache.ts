// review status:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { ResolvedSession } from '#/modules/auth/core';

/**
 * Sessions by token hash for 10 seconds: a page's burst of requests reads its session once.
 * The writer and the CDC listener (`session-listeners.ts`) drop a user's entries; other processes wait out the TTL.
 */
const sessionCache = new TTLCache<ResolvedSession>({ maxSize: 5000, defaultTtl: 10_000 });

/**
 * The cached session for a token hash, or else the session `read` resolves.
 * @returns The session; a refusal from `read` rejects and is never cached.
 */
export const loadCachedSession = (secretHash: string, read: () => Promise<ResolvedSession>): Promise<ResolvedSession> =>
  sessionCache.load(secretHash, read);

/** After a change to the user's sessions, row, memberships or system role. */
export const dropCachedSessions = (userId: string): void => {
  // Also discards every read in flight, whose user is not known yet: a session read before the change is never stored.
  sessionCache.invalidateWhere((entry) => entry.user.id === userId);
};

/** Drops every entry, standing in for the TTL passing in a test. */
export const clearSessionCache = (): void => sessionCache.clear();
