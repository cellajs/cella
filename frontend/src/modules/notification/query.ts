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

/** Sets `unreadCount` only on mark-all: the server counts rows past the page. The refetch undoes a failure. */
export const useMarkNotificationsReadMutation = () =>
  useMutation({
    mutationFn: (body: MarkNotificationsReadData['body']) => markNotificationsRead({ body }),
    onMutate: async (body) => {
      await cancelKeepingInvalidated(notificationKeys.list);
      const previous = queryClient.getQueryData(notificationsQueryOptions().queryKey);
      if (!previous) return;

      const readAt = new Date().toISOString();
      const shouldMark = (item: ListNotificationsResponse['results'][number]) => {
        if (body.contextId) return item.contextId === body.contextId;
        if (body.ids?.length) return body.ids.includes(item.id);
        return true;
      };

      const results = previous.results.map((item) => (item.readAt || !shouldMark(item) ? item : { ...item, readAt }));
      queryClient.setQueryData(notificationsQueryOptions().queryKey, {
        ...previous,
        results,
        ...(!body.contextId && !body.ids?.length && { unreadCount: 0 }),
      });
    },
    onSettled: () => invalidateNotifications(),
  });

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
export const unregisterPushSubscription = (endpoint: string) => removePushSubscription({ body: { endpoint } });
