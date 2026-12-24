// review:reviewed by:flipvanhaaren (2026-12-16, cf6daf60)

import { readRateLimit } from 'shared/sync/sync-pace';
import { pause } from '~/utils/waits';

// Latest server read rate-limit state; `resetsAt` is the rate-limit window end (epoch ms).
let lastReport = { left: readRateLimit.points, resetsAt: 0 };

// Parses the `read` bucket from `RateLimit`; a 429 includes only the limiter that rejected it.
const readReport = ({ headers }: Response) => {
  const [, left, seconds] = headers.get('ratelimit')?.match(/"read";r=(\d+);t=(\d+)/) ?? [];
  return left && seconds ? { left: Number(left), resetsAt: Date.now() + Number(seconds) * 1000 } : null;
};

export const recordRateLimit = (response: Response) => {
  lastReport = readReport(response) ?? lastReport;
};

/** True only when the shared read rate limiter rejected the request (false for route-specific 429s). */
export const isReadRejection = (response: Response) => response.status === 429 && readReport(response)?.left === 0;

/** Milliseconds until remaining read quota exceeds `share` of the budget; 0 before the first report. */
export const rateLimitWaitMs = (share: number) => {
  if (lastReport.left > readRateLimit.points * share) return 0;
  return Math.max(0, lastReport.resetsAt - Date.now());
};

let reportHeld: (heldMs: number) => void = () => {};

/** Registers a callback notified once per read rate-limit hold with the wait duration in ms. */
export const onReadsRateLimited = (listener: (heldMs: number) => void) => {
  reportHeld = listener;
};

// Probe interval releasing one held read early in case the cached limit report is stale.
const askAgainMs = 15_000;
let askAgainAt = 0;

const recheckMs = 1000;

/**
 * Waits while the read rate limit is exhausted until the window resets or a response reports headroom.
 * Releases one held read every `askAgainMs` to re-probe the API; rejects on abort.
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
