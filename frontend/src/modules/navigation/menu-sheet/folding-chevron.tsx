// review status:unreviewed

import type { IconComponent } from '~/modules/common/icons/types';
import { cn } from '~/utils/cn';

interface FoldingChevronProps {
  icon: IconComponent;
  /** Set while the unseen badge holds its place; hover or focus on a `group/chevron-host` widens it back in. */
  folded: boolean;
  className?: string;
}

/** Folds away for the row's unseen badge to keep every badge's end on one vertical line. */
export function FoldingChevron({ icon: Icon, folded, className }: FoldingChevronProps) {
  return (
    <span
      className={cn(
        'grid shrink-0 transition-[grid-template-columns,opacity] duration-200 ease-out motion-reduce:transition-none',
        folded
          ? 'grid-cols-[0fr] opacity-0 group-hover/chevron-host:grid-cols-[1fr] group-hover/chevron-host:opacity-100 group-focus-visible/chevron-host:grid-cols-[1fr] group-focus-visible/chevron-host:opacity-100'
          : 'grid-cols-[1fr]',
      )}
    >
      <span className="flex min-w-0 overflow-hidden">
        <Icon className={cn('text-faint-foreground shrink-0', className)} />
      </span>
    </span>
  );
}
