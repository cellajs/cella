// review:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const trueTime = Date.UTC(2026, 0, 1, 12, 0, 0, 700);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});

/** The error of `serverNow()` after a minute of responses, on a device whose clock is `offMs` off the server's. */
async function errorAfterResponses(offMs: number, responses = 60) {
  const { noteServerDate, serverNow } = await import('~/lib/server-clock');
  vi.setSystemTime(trueTime + offMs);
  for (let sent = 0; sent < responses; sent++) {
    const sentAt = Date.now();
    vi.advanceTimersByTime(40);
    // Whole seconds, as the header is written.
    const header = new Date(Date.now() - offMs).toUTCString();
    vi.advanceTimersByTime(40);
    noteServerDate(header, sentAt);
    vi.advanceTimersByTime(900);
  }
  return serverNow() - (Date.now() - offMs);
}

// An edit carries this time, and the server orders two people's edits by it.
describe('serverNow', () => {
  it.each([300, -300])('leaves a clock %i ms off the server within a second of it', async (offMs) => {
    expect(Math.abs(await errorAfterResponses(offMs))).toBeLessThan(1000);
  });

  it('leaves a right clock as it is', async () => {
    expect(await errorAfterResponses(0)).toBe(0);
  });

  it.each([5 * 60_000, -5 * 60_000, 86_400_000])('corrects a clock %i ms off to within the time a response takes', async (offMs) => {
    expect(Math.abs(await errorAfterResponses(offMs))).toBeLessThanOrEqual(100);
  });

  it('follows a device clock that is set right meanwhile', async () => {
    const { noteServerDate, serverNow } = await import('~/lib/server-clock');
    vi.setSystemTime(trueTime + 3_600_000);
    noteServerDate(new Date(trueTime).toUTCString(), Date.now());
    vi.setSystemTime(trueTime);
    noteServerDate(new Date(trueTime).toUTCString(), Date.now());
    expect(Math.abs(serverNow() - trueTime)).toBeLessThan(1000);
  });
});
