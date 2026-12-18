// review:unreviewed

import { CountBadge } from '~/modules/common/count-badge';
import { useMenu } from '~/modules/navigation/menu-sheet/helpers/use-menu';
import { activeUnseenChannelIds } from '~/modules/navigation/menu-sheet/helpers/use-menu-item-unseen-count';
import type { NavBadgeProps } from '~/modules/navigation/types';
import { useUnseenCount } from '~/modules/seen/use-unseen-count';
import { useUserStore } from '~/modules/user/user-store';
import { cn } from '~/utils/cn';

export function UnseenNavBadge({ isActive, className }: NavBadgeProps) {
  const userId = useUserStore((state) => state.user?.id);
  const { menu } = useMenu(userId);
  const totalUnseenCount = useUnseenCount(Object.values(menu).flatMap(activeUnseenChannelIds));

  if (isActive || totalUnseenCount === 0) return null;

  return <CountBadge count={totalUnseenCount} className={cn('absolute', className)} />;
}
