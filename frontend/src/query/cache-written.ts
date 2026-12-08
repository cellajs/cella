/** The count of cache changes the persister noted. */
let noted = 0;
/** The count of noted changes the store holds. */
let stored = 0;
let waits: { upTo: number; settle: () => void }[] = [];

export function noteCacheChange(): void {
  noted++;
}

/**
 * The persister runs each cache write through this, one at a time.
 * `write` reads the cache before its first await and resolves true once the store holds it.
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

/** Settles once a write stored the cache as it stands now; never while every write fails. */
export function whenCacheWritten(): Promise<void> {
  if (stored >= noted) return Promise.resolve();
  const upTo = noted;
  return new Promise((settle) => waits.push({ upTo, settle }));
}
