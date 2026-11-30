/** The count of cache changes the persister noted. */
let noted = 0;
/** The count of noted changes the store holds. */
let stored = 0;
let waits: { upTo: number; settle: () => void }[] = [];

/** The persister notes a cache change that waits for its write. */
export function noteCacheChange(): void {
  noted++;
}

/**
 * The persister runs each cache write through this, one at a time. `write` takes the cache as it stands before its
 * first await and resolves true once the store holds it; a change noted while it runs, or held by a write that failed or
 * was skipped, waits for the next write that stores the cache.
 */
export async function trackCacheWrite(write: () => Promise<boolean>): Promise<void> {
  const upTo = noted;
  if (!(await write())) return;
  stored = upTo;
  waits = waits.filter((wait) => {
    if (wait.upTo > stored) return true;
    wait.settle();
    return false;
  });
}

/** Settles once a write stored the cache as it stands, at once when the store holds it; never while every write fails. */
export function whenCacheWritten(): Promise<void> {
  if (stored >= noted) return Promise.resolve();
  const upTo = noted;
  return new Promise((settle) => waits.push({ upTo, settle }));
}
