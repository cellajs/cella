// review:unreviewed

import type { ReactNode } from 'react';
import { spyAnchorId } from '~/hooks/scroll-spy';
import { cn } from '~/utils/cn';

interface AsideAnchorProps {
  id: string;
  className?: string;
  children?: ReactNode;
}

export function AsideAnchor({ id, className, children }: AsideAnchorProps) {
  return (
    <div className={cn('last:mb-12 md:last:mb-[70vh]', className)}>
      <div id={spyAnchorId(id)} className="absolute -mt-16 h-16 w-[.05rem]" />
      {children}
    </div>
  );
}
