// review status:unreviewed

import { type ComponentType, type ReactNode, Suspense } from 'react';
import { PageSpinner } from '~/modules/common/spinner';

/** A query the page suspends on shows its fallback inside the layout, not above it. */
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
