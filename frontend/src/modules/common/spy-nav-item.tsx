// review:unreviewed

import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';
import { scrollToSectionOnClick } from '~/hooks/scroll-spy';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface IndicatorBarProps {
  /** One id per list: the bar springs between the rows that share it. */
  layoutId: string;
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
}

const barSpring = { type: 'spring', stiffness: 300, damping: 30, mass: 0.8 } as const;

export function IndicatorBar({ layoutId, animate = true, className, style }: IndicatorBarProps) {
  const barClassName = cn('bg-primary absolute left-2 ml-px w-[0.20rem] rounded-full', className);
  if (!animate) return <span className={barClassName} style={style} />;

  return <motion.span layoutId={layoutId} transition={barSpring} className={barClassName} style={style} />;
}

interface SpyNavItemProps {
  id: string;
  isActive: boolean;
  layoutId: string;
  className?: string;
  children: ReactNode;
}

/** The scroll spy marks this row active through its `data-spy-link`. */
export function SpyNavItem({ id, isActive, layoutId, className, children }: SpyNavItemProps) {
  const isMobile = useBreakpointBelow('sm', false);

  return (
    <div className="group/spy relative" data-spy-link={id} data-active={isActive}>
      {isActive && <IndicatorBar layoutId={layoutId} animate={!isMobile} className="inset-y-2" />}
      <Button
        variant="nav"
        size="sm"
        className={cn('group-data-spy-active/spy:text-foreground h-auto min-h-8 w-full gap-2 py-1.5 text-left whitespace-normal', className)}
        render={
          <Link
            to="."
            hash={id}
            // On the path alone, the router marks every row as the current page
            activeOptions={{ includeHash: true }}
            replace
            onClick={(event) => scrollToSectionOnClick(event, id)}
          />
        }
      >
        <span className="line-clamp-2 text-sm">{children}</span>
      </Button>
    </div>
  );
}
