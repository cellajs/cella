// review:unreviewed

import { type ComponentType, type ReactNode, Suspense } from 'react';
import { PageSpinner } from '~/modules/common/spinner';

/**
 * A page that suspends shows its fallback at once: the router's boundary passes from one sibling page to the next,
 * and in a navigation's transition it keeps the old page up until the new page's query resolves.
 */
export const withSuspense = (Component: ComponentType, fallback?: ReactNode) => {
  const Wrapped = () => (
    <Suspense fallback={fallback}>
      <Component />
    </Suspense>
  );
  Wrapped.displayName = `withSuspense(${Component.displayName || Component.name || 'Component'})`;
  return Wrapped;
};

export const withSuspenseSpinner = (Component: ComponentType) => withSuspense(Component, <PageSpinner />);
