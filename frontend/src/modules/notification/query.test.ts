// review:unreviewed

import '~/query/tests/query-client-env';
import type { ListNotificationsResponse } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The hook returns its options, so the optimistic patch runs without rendering.
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useMutation: (options: unknown) => options,
}));

const { queryClient } = await import('~/query/query-client');
const { notificationKeys, useMarkNotificationsReadMutation } = await import('~/modules/notification/query');

interface MarkReadOptions {
  onMutate: (body: { threadId?: string }) => Promise<unknown>;
}

/** The mocked useMutation hands back its options, which the hook's return type does not describe. */
const options = () => useMarkNotificationsReadMutation() as unknown as MarkReadOptions;

const unread = (id: string) => ({ id, threadId: id, readAt: null }) as ListNotificationsResponse['results'][number];

afterEach(() => queryClient.clear());

describe('useMarkNotificationsReadMutation', () => {
  it('marks a thread read in the cached page and lowers the unread count, which includes rows past the page, by its rows alone', async () => {
    queryClient.setQueryData<ListNotificationsResponse>(notificationKeys.list, {
      results: [unread('a'), unread('b')],
      totalSize: 45,
      unreadCount: 45,
    });

    await options().onMutate({ threadId: 'a' });

    const cached = queryClient.getQueryData<ListNotificationsResponse>(notificationKeys.list);
    expect(cached?.results.map((item) => item.readAt !== null)).toEqual([true, false]);
    expect(cached?.unreadCount).toBe(44);
  });
});
