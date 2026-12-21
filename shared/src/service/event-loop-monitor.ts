// review:unreviewed

import { type ELDHistogram, monitorEventLoopDelay } from 'node:perf_hooks';

/** Sampling window duration; a burst clears from the reading within two windows. */
export const eventLoopWindowMs = 30_000;

/** Delay from which a service's own health reads degraded or unhealthy. */
export const eventLoopDelayLimitsMs = { degraded: 100, unhealthy: 1_000 } as const;

/** The sampling timer's interval, which every sample includes even when the loop has no delay. */
const resolutionMs = 20;

let histogram: ELDHistogram | null = null;

/** Mean of the last ended window; null until the first window ends. */
let lastWindowMeanNs: number | null = null;

function startedHistogram(): ELDHistogram {
  if (histogram) return histogram;
  const started = monitorEventLoopDelay({ resolution: resolutionMs });
  started.enable();
  // Each window starts empty: a reading tells how the loop does now, never an hour ago.
  setInterval(() => {
    lastWindowMeanNs = started.mean;
    started.reset();
  }, eventLoopWindowMs).unref();
  histogram = started;
  return started;
}

function toDelayMs(meanNs: number | null): number {
  if (meanNs === null || !Number.isFinite(meanNs)) return 0;
  return Math.max(0, Math.round((meanNs / 1e6 - resolutionMs) * 10) / 10);
}

/** Mean event-loop delay: the worse of the last ended window and the running one; the first call starts sampling. */
export function getEventLoopDelayMs(): number {
  const runningWindowMeanNs = startedHistogram().mean;
  return Math.max(toDelayMs(lastWindowMeanNs), toDelayMs(runningWindowMeanNs));
}
