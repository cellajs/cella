// review:unreviewed

import type { ReactNode } from 'react';
import { spyAnchorId } from '~/hooks/scroll-spy';
import { cn } from '~/utils/cn';

interface AsideAnchorProps {
  id: string;
  className?: string;
  children?: ReactNode;
}

/** Marks section `id` for the scroll spy; the last one leaves room to scroll to the top. */
export function AsideAnchor({ id, className, children }: AsideAnchorProps) {
  return (
    // `relative`: in a sheet the anchor would otherwise stay put while the section scrolls.
    <div className={cn('relative last:mb-12 md:last:mb-[70vh]', className)}>
      <div id={spyAnchorId(id)} className="absolute -mt-16 h-16 w-[.05rem]" />
      {children}
    </div>
  );
}
