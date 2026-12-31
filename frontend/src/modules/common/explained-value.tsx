// review:unreviewed

import type { ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '~/modules/ui/popover';
import { cn } from '~/utils/cn';

interface ExplainedValueProps {
  children: ReactNode;
  /** Why the value is what it is, such as "-" or a capped number. */
  reason: string;
  muted?: boolean;
  className?: string;
  tabIndex?: number;
}

/** @public A value with a dotted underline whose reason opens in a card, on hover, a tap or a key: a tooltip shows on no phone. */
export function ExplainedValue({ children, reason, muted, className, tabIndex }: ExplainedValueProps) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        closeDelay={150}
        tabIndex={tabIndex}
        className={cn(
          'focus-effect w-fit cursor-pointer rounded-sm px-1 text-left underline decoration-dotted underline-offset-4 pointer-coarse:py-1.5',
          muted && 'text-muted-foreground',
          className,
        )}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" collisionPadding={16} className="w-fit max-w-[min(18rem,calc(100vw-2rem))] p-3 text-sm text-pretty">
        {reason}
      </PopoverContent>
    </Popover>
  );
}
