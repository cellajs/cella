// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { CountBadge } from '~/modules/common/count-badge';
import type { NavBadgeProps } from '~/modules/navigation/types';
import { notificationsQueryOptions } from '~/modules/notification/query';
import { cn } from '~/utils/cn';

export function UnreadCountBadge({ className }: { className?: string }) {
  const { data } = useQuery(notificationsQueryOptions());
  const unreadCount = data?.unreadCount ?? 0;

  if (unreadCount === 0) return null;

  return <CountBadge count={unreadCount} variant="destructive" className={className} />;
}

/** Hidden while the sheet is open: its header shows the count. */
export function UnreadNavBadge({ isActive, className }: NavBadgeProps) {
  if (isActive) return null;
  return <UnreadCountBadge className={cn('absolute', className)} />;
}
