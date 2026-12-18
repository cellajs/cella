// review:unreviewed

/** How far the server's clock is ahead of this device's, in ms; it stays 0 while the device's clock is right. */
let aheadMs = 0;

/** Corrects the difference by one answer: the server wrote its `Date` header, in whole seconds, between `sentAt` and now. */
export function noteServerDate(date: string | null, sentAt: number): void {
  const serverMs = Date.parse(date ?? '');
  if (Number.isNaN(serverMs)) return;
  aheadMs = Math.min(Math.max(aheadMs, serverMs - Date.now()), serverMs + 999 - sentAt);
}

/** Now by the server's clock, in ms: it orders the edits of devices whose own clocks differ. */
export const serverNow = (): number => Date.now() + aheadMs;
