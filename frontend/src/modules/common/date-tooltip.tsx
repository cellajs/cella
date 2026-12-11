// review status:unreviewed

import type { ReactNode } from 'react';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { dateFull } from '~/utils/date-full';

interface DateTooltipProps {
  date?: string | null | Date;
  children: ReactNode;
  className?: string;
}

/** Shows the exact date and time on hover; the span around `children` is the only box it adds. */
export function DateTooltip({ date, children, className }: DateTooltipProps) {
  const content = dateFull(date);
  if (!content) return <span className={className}>{children}</span>;

  return (
    <TooltipButton toolTipContent={content}>
      <span className={className}>{children}</span>
    </TooltipButton>
  );
}
