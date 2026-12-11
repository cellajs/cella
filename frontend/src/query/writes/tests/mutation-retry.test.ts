// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '~/lib/api';
import { mutationRetry, mutationRetryDelay, replayRetry } from '~/query/writes/mutation-retry';

describe('mutationRetry', () => {
  it('retries a network failure a bounded number of times, and a server error never', () => {
    const netErr = new NetworkError('Failed to fetch');
    expect([0, 1, 2, 3, 10].map((failureCount) => mutationRetry(failureCount, netErr))).toEqual([true, true, true, false, false]);
    expect(mutationRetry(0, new ApiError({ status: 409 }))).toBe(false);
    expect(mutationRetry(0, new ApiError({ status: 500 }))).toBe(false);
  });
});

describe('replayRetry', () => {
  const netErr = new NetworkError('Failed to fetch');

  it('retries a sync write past any count on a network failure, since the server may have applied the try whose answer was lost', () => {
    const retry = replayRetry(() => ({ id: 'task-1', stx: { mutationId: 'm-1' } }));
    expect([0, 3, 50].map((failureCount) => retry(failureCount, netErr))).toEqual([true, true, true]);
    expect(retry(0, new ApiError({ status: 500 }))).toBe(false);
    expect(retry(0, new ApiError({ status: 409 }))).toBe(false);
  });

  it('keeps the bounded network retry for a write without an stx', () => {
    const retry = replayRetry(() => ({ email: 'someone@example.com' }));
    expect([0, 2, 3].map((failureCount) => retry(failureCount, netErr))).toEqual([true, true, false]);
  });

  it('waits out a rate limit on a replay with no count, and settles a live write the rate limiter refuses', () => {
    const rateLimited = new ApiError({ status: 429, type: 'too_many_requests', retryAfter: 12 });
    const replay = replayRetry(() => ({ id: 'task-1', stx: { mutationId: 'm-1', replayed: true } }));
    expect([0, 3, 50].map((failureCount) => replay(failureCount, rateLimited))).toEqual([true, true, true]);
    expect(mutationRetryDelay(0, rateLimited)).toBe(12_000);

    const live = replayRetry(() => ({ id: 'task-1', stx: { mutationId: 'm-1' } }));
    expect(live(0, rateLimited)).toBe(false);
  });

  it('holds a sync write the API of another release refuses past any count, and settles a write without an stx', () => {
    const updateRequired = new ApiError({ status: 400, type: 'update_required' });
    const sync = replayRetry(() => ({ id: 'task-1', stx: { mutationId: 'm-1' } }));
    expect([0, 3, 50].map((failureCount) => sync(failureCount, updateRequired))).toEqual([true, true, true]);

    const plain = replayRetry(() => ({ email: 'someone@example.com' }));
    expect(plain(0, updateRequired)).toBe(false);
  });
});
