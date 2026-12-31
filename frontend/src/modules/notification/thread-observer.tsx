// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { getDeepLinkParams } from '~/lib/entity-modules';
import { usePageVisible } from '~/lib/page-visibility';
import { mayHoldUnread, notificationsQueryOptions, useMarkNotificationsReadMutation } from '~/modules/notification/query';

/** The threads the URL opens, through the `deepLinkParam` of each product. */
export function UrlThreadObservers() {
  const threadIds = useSearch({
    strict: false,
    select: (search: Record<string, unknown>) =>
      getDeepLinkParams()
        .map((param) => search[param])
        .filter((id) => typeof id === 'string'),
  });

  return threadIds.map((threadId) => <ThreadObserver key={threadId} threadId={threadId} />);
}

interface ThreadObserverProps {
  /** The id of the row whose page or card shows the thread: a comment's is its host's. */
  threadId: string;
}

/**
 * Draws nothing: while it is mounted and the page is in view, the thread's notifications are marked read.
 * A view that shows a row in full without its `deepLinkParam` in the URL renders it.
 */
export function ThreadObserver({ threadId }: ThreadObserverProps) {
  const isOnline = useOnlineManager();
  const isVisible = usePageVisible();
  const { data: isUnread = false } = useQuery({
    ...notificationsQueryOptions(),
    select: (inbox) => mayHoldUnread(inbox, threadId),
    refetchOnMount: false,
  });
  const { mutate: markRead, isError } = useMarkNotificationsReadMutation({ suppressGlobalErrorToast: true });

  // A failed request is not repeated while the thread stays open: the refetch that follows it would start the next one.
  const isDue = isUnread && isVisible && isOnline && !isError;

  useEffect(() => {
    if (isDue) markRead({ threadId });
  }, [isDue, threadId, markRead]);

  return null;
}
