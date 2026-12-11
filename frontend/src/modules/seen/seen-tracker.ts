// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { appConfig } from 'shared';
import { notificationsQueryOptions } from '~/modules/notification/query';
import { seenStore } from '~/modules/seen/seen-store';
import { onPageHide } from '~/utils/on-page-hide';

declare global {
  interface Window {
    __flushSeen?: () => void;
  }
}

/** Runs the seen flush interval, the flush on hide and the PWA badge; mount it once. */
export function SeenTracker() {
  useEffect(() => {
    const { startFlushInterval, stopFlushInterval, flush } = seenStore.getState();
    startFlushInterval();
    const stopHideFlush = onPageHide(() => void flush());

    const isDev = appConfig.mode === 'development';

    if (isDev) {
      window.__flushSeen = flush;
      console.debug('[SeenTracker] initialized, call window.__flushSeen() to flush manually');
    }

    return () => {
      stopFlushInterval();
      stopHideFlush();
      if (isDev) delete window.__flushSeen;
    };
  }, []);

  useAppBadge();

  return null;
}

/** The PWA badge counts unread notifications: a badge lit by unseen counts, which rarely reach zero, gets ignored. */
function useAppBadge() {
  const { data } = useQuery(notificationsQueryOptions());
  const unreadCount = data?.unreadCount ?? 0;

  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;

    // Rejects where the badge permission is missing (the notification permission on iOS).
    if (unreadCount > 0) void navigator.setAppBadge(unreadCount).catch(() => {});
    else void navigator.clearAppBadge().catch(() => {});
  }, [unreadCount]);
}
