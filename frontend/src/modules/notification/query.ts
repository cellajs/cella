// review:unreviewed

import { queryOptions, useMutation } from '@tanstack/react-query';
import {
  type CreatePushSubscriptionData,
  createPushSubscription,
  getNotificationPreferences,
  getPushVapid,
  type ListNotificationsResponse,
  listNotifications,
  type MarkNotificationsReadData,
  markNotificationsRead,
  removePushSubscription,
  resubscribeNotifications,
  type UnsubscribeNotificationsData,
  type UpdateNotificationPreferencesData,
  unsubscribeNotifications,
  updateNotificationPreferences,
} from 'sdk';
import type { ApiError } from '~/lib/api';
import { cancelKeepingInvalidated } from '~/query/lists/cache-mutations';
import { queryClient } from '~/query/query-client';
import type { QueryMeta } from '~/query/query-meta';

export const notificationKeys = { list: ['me', 'notifications'] as const, preferences: ['me', 'notification-preferences'] as const };

/** The stale time and the window-focus refetch cover a tab that missed a `notification.*` signal. */
export const notificationsQueryOptions = () =>
  queryOptions({
    queryKey: notificationKeys.list,
    queryFn: () => listNotifications({ query: { maxPageSize: 30 } }),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
  });

export const invalidateNotifications = () => queryClient.invalidateQueries({ queryKey: notificationKeys.list });

/** Patches the cached inbox at once; the refetch undoes a failure and counts a thread's rows past the page. */
export const useMarkNotificationsReadMutation = (meta?: QueryMeta) =>
  useMutation({
    mutationFn: (body: MarkReadBody) => markNotificationsRead({ body }),
    meta,
    onMutate: async (body) => {
      await cancelKeepingInvalidated(notificationKeys.list);
      queryClient.setQueryData(notificationsQueryOptions().queryKey, (inbox) => inbox && withRowsRead(inbox, body));
    },
    onSettled: () => invalidateNotifications(),
  });

type MarkReadBody = MarkNotificationsReadData['body'];

function withRowsRead(inbox: ListNotificationsResponse, { ids, threadId }: MarkReadBody): ListNotificationsResponse {
  const readAt = new Date().toISOString();
  const isMarked = (row: InboxRow) => !row.readAt && (threadId ? row.threadId === threadId : !ids || ids.includes(row.id));

  return {
    ...inbox,
    results: inbox.results.map((row) => (isMarked(row) ? { ...row, readAt } : row)),
    unreadCount: ids || threadId ? inbox.unreadCount - inbox.results.filter(isMarked).length : 0,
  };
}

type InboxRow = ListNotificationsResponse['results'][number];

/** Whether the thread has unread rows, as far as the cached page tells: true while unread rows past it may be the thread's. */
export function mayHoldUnread({ results, unreadCount }: ListNotificationsResponse, threadId: string): boolean {
  const unreadRows = results.filter((row) => !row.readAt);
  return unreadCount > unreadRows.length || unreadRows.some((row) => row.threadId === threadId);
}

export const notificationPreferencesQueryOptions = () =>
  queryOptions({ queryKey: notificationKeys.preferences, queryFn: ({ signal }) => getNotificationPreferences({ signal }) });

/** Partial update: the server merges per key, so an older tab cannot clobber a preference it never knew. */
export const useUpdateNotificationPreferencesMutation = () =>
  useMutation({
    mutationFn: (body: UpdateNotificationPreferencesData['body']) => updateNotificationPreferences({ body }),
    onSuccess: (updated) => queryClient.setQueryData(notificationPreferencesQueryOptions().queryKey, updated),
  });

/** Toggles one email category with an unsubscribe link's token; needs no session. */
export const useEmailCategoryMutation = () =>
  useMutation<void, ApiError, { query: UnsubscribeNotificationsData['query']; enabled: boolean }>({
    mutationKey: ['me', 'email-category'],
    mutationFn: async ({ query, enabled }) => {
      if (enabled) await resubscribeNotifications({ query });
      else await unsubscribeNotifications({ query });
    },
  });

export const fetchPushVapid = () => getPushVapid();
export const registerPushSubscription = (body: CreatePushSubscriptionData['body']) => createPushSubscription({ body });
export const unregisterPushSubscription = () => removePushSubscription();
