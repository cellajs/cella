// review:unreviewed

import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '~/lib/api';
import { mutationRetry, retryDelayMs, syncWriteRetry } from '~/query/writes/mutation-retry';

describe('mutationRetry', () => {
  it('retries a network failure a bounded number of times, and a server error never', () => {
    const netErr = new NetworkError('Failed to fetch');
    expect([0, 1, 2, 3, 10].map((failureCount) => mutationRetry(failureCount, netErr))).toEqual([true, true, true, false, false]);
    expect(mutationRetry(0, new ApiError({ status: 409 }))).toBe(false);
    expect(mutationRetry(0, new ApiError({ status: 500 }))).toBe(false);
  });
});

describe('syncWriteRetry', () => {
  const undecided = [
    new NetworkError('Failed to fetch'),
    new ApiError({ status: 503 }),
    new ApiError({ status: 429, type: 'too_many_requests', retryAfter: 12 }),
    new ApiError({ status: 400, type: 'update_required' }),
    new ApiError({ status: 409, type: 'write_conflict' }),
  ];

  it('sends a sync write past any count until the server decides it, and takes any other response as final', () => {
    const retry = syncWriteRetry(() => ({ id: 'task-1', stx: { mutationId: 'm-1' } }));
    for (const error of undecided) expect([0, 3, 50].map((failureCount) => retry(failureCount, error))).toEqual([true, true, true]);
    for (const status of [403, 404, 409, 422, 500]) expect(retry(0, new ApiError({ status }))).toBe(false);
  });

  it('keeps the bounded network retry for a write without an stx', () => {
    const retry = syncWriteRetry(() => ({ email: 'someone@example.com' }));
    expect([0, 2, 3].map((failureCount) => retry(failureCount, undecided[0]))).toEqual([true, true, false]);
    for (const error of undecided.slice(1)) expect(retry(0, error)).toBe(false);
  });

  it('waits as long as a rate limit specifies', () => {
    expect(retryDelayMs(0, undecided[2])).toBe(12_000);
  });
});
