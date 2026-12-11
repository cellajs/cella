// review status:unreviewed

/** FNV-1a 32-bit: the stable moment of a client and view in a spread window, shared by the fetch prioritizer and bench. */
export function hashSpread(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
