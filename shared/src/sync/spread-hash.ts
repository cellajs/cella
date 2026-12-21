// review:unreviewed

/** FNV-1a 32-bit hash placing a client and lane at a stable offset within a jitter window (shared by prioritizer and bench). */
export function hashSpread(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
