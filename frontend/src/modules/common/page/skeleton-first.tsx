// review:unreviewed

import { type ReactNode, Suspense, useDeferredValue } from 'react';
import { getIsForward } from '~/routes/-nav-transition';

interface SkeletonFirstProps {
  skeleton: ReactNode;
  children: ReactNode;
}

/**
 * For a page that is heavy to render: a click paints its skeleton at once, and the content follows. With its data cached
 * nothing suspends, and a plain `Suspense` would keep the page being left up until the content has rendered.
 * @public
 */
export function SkeletonFirst({ skeleton, children }: SkeletonFirstProps) {
  // A step back renders the content at once: the router restores a scroll only as far down as the skeleton reaches
  const ready = useDeferredValue(true, !getIsForward());
  return <Suspense fallback={skeleton}>{ready ? children : skeleton}</Suspense>;
}
