// review:unreviewed

// Estimated server clock offset in ms (0 when clocks match).
let aheadMs = 0;

/** Clamps clock skew using a response `Date` header (1 s resolution) bounded by `sentAt` and now. */
export function noteServerDate(date: string | null, sentAt: number): void {
  const serverMs = Date.parse(date ?? '');
  if (Number.isNaN(serverMs)) return;
  aheadMs = Math.min(Math.max(aheadMs, serverMs - Date.now()), serverMs + 999 - sentAt);
}

/** Current server-adjusted timestamp in ms for cross-device edit ordering. */
export const serverNow = (): number => Date.now() + aheadMs;
