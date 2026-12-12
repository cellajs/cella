// review:flipvanhaaren status:reviewed (2026-12-12, 0b88ef56)

export function stableArray<T>(prev: T[], next: T[]): T[] {
  if (prev.length === next.length && prev.every((item, i) => item === next[i])) return prev;
  return next;
}
