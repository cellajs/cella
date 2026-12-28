// review:unreviewed

import '~/query/tests/query-client-env';
import { MutationObserver, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '~/lib/api';
import { untilHeldForUpdate } from '~/query/writes/mutation-retry';

const { queryClient } = await import('~/query/query-client');
const { syncWriteOptions } = await import('~/query/writes/mutation-queue');

// The app's own client with its mutation defaults; only `retryDelay` is shortened so the retry budget runs out at once.
describe('mutation pausing on connectivity failure', () => {
  beforeEach(() => onlineManager.setOnline(true));

  afterEach(() => {
    queryClient.clear();
    onlineManager.setOnline(true);
  });

  it('pauses a network-failed mutation instead of erroring, then resumes on reconnect', async () => {
    onlineManager.setOnline(false);

    const observer = new MutationObserver(queryClient, {
      mutationKey: ['thing', 'update'],
      retryDelay: 0,
      mutationFn: async (vars: { id: string }) => {
        if (!onlineManager.isOnline()) throw new NetworkError('Failed to fetch');
        return { ok: vars.id };
      },
    });

    // Stays pending while paused; guard the promise so a later rejection isn't unhandled.
    observer.mutate({ id: 'a' }).catch(() => {});

    const mutation = queryClient.getMutationCache().getAll()[0];
    await vi.waitFor(() => expect(mutation.state.isPaused).toBe(true));

    // The paused, non-error state is what provider.tsx dehydrates into the replay queue.
    expect(mutation.state.status).toBe('pending');
    expect(mutation.state.failureCount).toBeGreaterThanOrEqual(1);

    // Reconnect and resume, as the restore at a database's bind does.
    onlineManager.setOnline(true);
    await queryClient.resumePausedMutations();

    await vi.waitFor(() => expect(mutation.state.status).toBe('success'));
    expect(mutation.state.isPaused).toBe(false);
    expect(mutation.state.data).toEqual({ ok: 'a' });
  });
});

// An upload's caller writes its blocks once the create has its response or is stored: one that waited on a held create lost them at the reload.
describe('a create the API of another release rejects', () => {
  afterEach(() => queryClient.clear());

  const create = (send: () => Promise<unknown>) => {
    const mutation = queryClient
      .getMutationCache()
      .build(queryClient, { ...syncWriteOptions, mutationKey: ['thing', 'create'], retryDelay: 60_000, mutationFn: send });
    const settled = mutation.execute(undefined).then(
      () => 'resolved',
      () => 'rejected',
    );
    return Promise.race([settled, untilHeldForUpdate(queryClient, mutation).then(() => 'held')]);
  };

  it('releases its caller, and the caller of a create queued behind it', async () => {
    const updateRequired = () => Promise.reject(new ApiError({ status: 400, type: 'update_required' }));
    const first = create(updateRequired);
    const queued = create(async () => null);

    expect(await Promise.all([first, queued])).toEqual(['held', 'held']);
    expect(
      queryClient
        .getMutationCache()
        .getAll()
        .map(({ state }) => state.status),
    ).toEqual(['pending', 'pending']);
  });

  it('leaves a create the API rejects for another reason to its own response', async () => {
    expect(await create(() => Promise.reject(new ApiError({ status: 409 })))).toBe('rejected');
  });
});
