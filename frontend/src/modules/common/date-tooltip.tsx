// review:unreviewed

import type { ReactNode } from 'react';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { dateFull } from '~/utils/format-date';

interface DateTooltipProps {
  date: string | Date;
  children: ReactNode;
  className?: string;
}

export function DateTooltip({ date, children, className }: DateTooltipProps) {
  return (
    <TooltipButton toolTipContent={dateFull(date)}>
      <span className={className}>{children}</span>
    </TooltipButton>
  );
}
