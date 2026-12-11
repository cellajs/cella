// review status:unreviewed

import { afterEach, describe, expect, it } from 'vitest';
import { setSyncHealth, syncStaleTime } from '~/query/lists/sync-stale-state';

const fiveMinutes = 5 * 60 * 1000;
const healthy = { streamHealthy: true, cdcAway: false };

describe('syncStaleTime freshness contract', () => {
  // The health is module state, shared across cases.
  afterEach(() => setSyncHealth(healthy));

  it('keeps product queries fresh only while the stream is healthy and CDC reads', () => {
    setSyncHealth(healthy);
    expect(syncStaleTime()).toBe(Number.POSITIVE_INFINITY);

    // CDC away leaves the stream open and healthy, and brings nothing.
    for (const health of [
      { ...healthy, streamHealthy: false },
      { ...healthy, cdcAway: true },
    ]) {
      setSyncHealth(health);
      expect(syncStaleTime()).toBe(fiveMinutes);
      setSyncHealth(healthy);
      expect(syncStaleTime()).toBe(Number.POSITIVE_INFINITY);
    }
  });
});
