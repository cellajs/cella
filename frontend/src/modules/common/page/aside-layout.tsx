import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

interface AsideLayoutProps {
  /** Shown from `lg` up in a column of `--container-aside`, which stretches to the content's height for a sticky aside. */
  aside?: ReactNode;
  className?: string;
  /** Beside an aside, one element: the content column. */
  children: ReactNode;
}

/** A page's content beside an optional aside. Without one, the content centers at `max-w-content`, the width it has beside an aside. */
export function AsideLayout({ aside, className, children }: AsideLayoutProps) {
  return (
    <div className={cn(aside ? 'lg:grid lg:grid-cols-[var(--container-aside)_minmax(0,1fr)] lg:gap-4' : 'max-w-content mx-auto w-full', className)}>
      {aside && <div className="max-lg:hidden">{aside}</div>}
      {children}
    </div>
  );
}
