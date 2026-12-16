// review:reviewed by:flipvanhaaren (2026-12-16, cf6daf60)

import { readRateLimit } from 'shared/sync/sync-pace';
import { pause } from '~/utils/waits';

/** The API's last report of the read rate limit; `resetsAt` is its window's end. */
let lastReport = { left: readRateLimit.points, resetsAt: 0 };

/** What a response says of the read rate limit in its `RateLimit` field; a refusal names only the limiter that refused. */
const readReport = ({ headers }: Response) => {
  const [, left, seconds] = headers.get('ratelimit')?.match(/"read";r=(\d+);t=(\d+)/) ?? [];
  return left && seconds ? { left: Number(left), resetsAt: Date.now() + Number(seconds) * 1000 } : null;
};

export const recordRateLimit = (response: Response) => {
  lastReport = readReport(response) ?? lastReport;
};

/** False for a 429 of a route's own limiter. */
export const isReadRefusal = (response: Response) => response.status === 429 && readReport(response)?.left === 0;

/** Milliseconds until more than `share` of the read rate limit is left; 0 before the first report. */
export const rateLimitWaitMs = (share: number) => {
  if (lastReport.left > readRateLimit.points * share) return 0;
  return Math.max(0, lastReport.resetsAt - Date.now());
};

let reportHeld: (heldMs: number) => void = () => {};

/** Sets what hears that reads are held: once per hold, with the wait in ms. */
export const onReadsRateLimited = (listener: (heldMs: number) => void) => {
  reportHeld = listener;
};

/** Held reads wait this long before one of them asks the API again: the report that holds them can be wrong. */
const askAgainMs = 15_000;
/** When the next held read asks; 0 while reads go. */
let askAgainAt = 0;

/** How often a held read looks at the last report again. */
const recheckMs = 1000;

/**
 * Waits while the read rate limit is spent, until its window ends or an answer reports reads left.
 * Every `askAgainMs` one held read returns ahead of that, to ask the API again.
 * @throws the signal's reason once it aborts.
 */
export async function waitForReadRateLimit(signal?: AbortSignal): Promise<void> {
  for (let heldMs = rateLimitWaitMs(0); heldMs > 0; heldMs = rateLimitWaitMs(0)) {
    const now = Date.now();
    if (!askAgainAt) {
      askAgainAt = now + askAgainMs;
      reportHeld(heldMs);
    } else if (now >= askAgainAt) {
      askAgainAt = now + askAgainMs;
      return;
    }
    await pause(Math.min(heldMs, recheckMs), signal);
  }
  askAgainAt = 0;
}
