// review status:unreviewed

import '~/query/tests/query-client-env';
import { MutationObserver, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '~/lib/api';
import { untilHeldForUpdate } from '~/query/writes/mutation-retry';

const { queryClient } = await import('~/query/query-client');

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

  it('flags the stx of a mutation that pauses offline, so the request it sends on resume is a replay', async () => {
    onlineManager.setOnline(false);

    const stx = { mutationId: 'm-1', sourceId: 'tab-1', fieldTimestamps: { name: '1710500000123:0001:abcde' } };
    const sent: unknown[] = [];
    const observer = new MutationObserver(queryClient, {
      mutationKey: ['thing', 'update'],
      retryDelay: 0,
      mutationFn: async (vars: { id: string; stx: typeof stx }) => {
        sent.push({ ...vars.stx });
        if (!onlineManager.isOnline()) throw new NetworkError('Failed to fetch');
        return { ok: vars.id };
      },
    });

    observer.mutate({ id: 'a', stx }).catch(() => {});
    const mutation = queryClient.getMutationCache().getAll()[0];
    await vi.waitFor(() => expect(mutation.state.isPaused).toBe(true));

    onlineManager.setOnline(true);
    await queryClient.resumePausedMutations();
    await vi.waitFor(() => expect(mutation.state.status).toBe('success'));

    // The first attempt goes unflagged, for the server to order it by arrival; the resumed attempt adds the flag.
    const { mutationId, sourceId, fieldTimestamps } = stx;
    expect(sent).toEqual([
      { mutationId, sourceId, fieldTimestamps },
      { mutationId, sourceId, fieldTimestamps, replayed: true },
    ]);
  });

  // A flagged edit that waited online would lose to edits made elsewhere meanwhile.
  it('sends an edit that waited online behind another of its scope unflagged, so the server orders it by arrival', async () => {
    let release = () => {};
    const sent: unknown[] = [];
    const edit = (stx: { mutationId: string }, answer: () => Promise<unknown>) =>
      new MutationObserver(queryClient, {
        mutationKey: ['thing', 'update'],
        scope: { id: 'thing' },
        mutationFn: async (vars: { stx: typeof stx }) => {
          sent.push({ ...vars.stx });
          return answer();
        },
      })
        .mutate({ stx })
        .catch(() => {});

    const first = edit({ mutationId: 'm-5' }, () => new Promise<void>((resolve) => (release = resolve)));
    const waited = edit({ mutationId: 'm-6' }, async () => null);
    await vi.waitFor(() => expect(queryClient.getMutationCache().getAll()[1].state.isPaused).toBe(true));
    release();
    await Promise.all([first, waited]);

    expect(sent).toEqual([{ mutationId: 'm-5' }, { mutationId: 'm-6' }]);
  });

  it('flags a mutation restored paused from the persisted cache', () => {
    const paused = { stx: { mutationId: 'm-3' } };
    const live = { stx: { mutationId: 'm-4' } };
    const restore = (variables: unknown, isPaused: boolean) =>
      queryClient.getMutationCache().build(
        queryClient,
        { mutationKey: ['thing', 'create'], mutationFn: async () => null },
        {
          context: undefined,
          data: undefined,
          error: null,
          failureCount: 0,
          failureReason: null,
          isPaused,
          status: 'pending',
          variables,
          submittedAt: Date.now(),
        },
      );

    restore(paused, true);
    restore(live, false);

    expect(paused.stx).toEqual({ mutationId: 'm-3', replayed: true });
    expect(live.stx).toEqual({ mutationId: 'm-4' });
  });
});

// An upload's caller writes its blocks once the create is answered or stored: one that waited on a held create lost them at the reload.
describe('a create the API of another release refuses', () => {
  afterEach(() => queryClient.clear());

  const create = (mutationId: string, answer: () => Promise<unknown>) => {
    const mutation = queryClient
      .getMutationCache()
      .build(queryClient, { mutationKey: ['thing', 'create'], scope: { id: 'thing' }, retryDelay: 60_000, mutationFn: answer });
    const answered = mutation.execute({ stx: { mutationId } }).then(
      () => 'answered',
      () => 'refused',
    );
    return Promise.race([answered, untilHeldForUpdate(queryClient, mutation).then(() => 'held')]);
  };

  it('releases its caller, and the caller of a create queued behind it', async () => {
    const updateRequired = () => Promise.reject(new ApiError({ status: 400, type: 'update_required' }));
    const first = create('m-7', updateRequired);
    const queued = create('m-8', async () => null);

    expect(await Promise.all([first, queued])).toEqual(['held', 'held']);
    expect(
      queryClient
        .getMutationCache()
        .getAll()
        .map(({ state }) => state.status),
    ).toEqual(['pending', 'pending']);
  });

  it('leaves a create the API refuses for another reason to its own answer', async () => {
    expect(await create('m-9', () => Promise.reject(new ApiError({ status: 409 })))).toBe('refused');
  });
});
