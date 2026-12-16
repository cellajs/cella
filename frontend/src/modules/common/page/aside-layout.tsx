// review:unreviewed

import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

interface AsideLayoutProps {
  aside?: ReactNode;
  className?: string;
  /** With `aside` set, one element: the content column. */
  children: ReactNode;
}

export function AsideLayout({ aside, className, children }: AsideLayoutProps) {
  return (
    <div className={cn(aside ? 'lg:grid lg:grid-cols-[var(--container-aside)_minmax(0,1fr)] lg:gap-4' : 'max-w-content mx-auto w-full', className)}>
      {aside && <div className="max-lg:hidden">{aside}</div>}
      {children}
    </div>
  );
}
