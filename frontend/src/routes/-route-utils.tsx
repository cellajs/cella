// review:reviewed by:flipvanhaaren (2026-12-14, 0527b428)

import { type ErrorComponentProps, useMatch, useMatches } from '@tanstack/react-router';
import i18n from 'i18next';
import { type ComponentType, type ReactNode, Suspense } from 'react';
import { ApiError } from '~/lib/api';
import { boundaryOf } from '~/lib/boundary';
import { ErrorNotice } from '~/modules/common/error-notice';
import { PageSpinner } from '~/modules/common/spinner';

/** Severity `info`: a path that matches nothing leaves nothing to reload or report. */
const pageNotFoundError = () => new ApiError({ type: 'page_not_found', severity: 'info', status: 404, detail: i18n.t('error:page_not_found.text') });

function useFailedRouteFrame() {
  const routeId = useMatch({ strict: false, select: (match) => match.routeId });
  const matches = useMatches();
  const failedAt = matches.findIndex((match) => match.routeId === routeId);
  const above = matches.slice(0, failedAt);
  const homePath = matches.slice(0, failedAt + 1).findLast((match) => match.staticData.errorHome)?.staticData.errorHome;
  return { boundary: boundaryOf(above.map((match) => match.staticData)) ?? 'root', homePath };
}

export function RouteErrorComponent({ error, reset }: ErrorComponentProps) {
  const { boundary, homePath } = useFailedRouteFrame();
  return <ErrorNotice error={error} resetErrorBoundary={reset} boundary={boundary} homePath={homePath} />;
}

/** A route that throws `notFound()` sets this as its `notFoundComponent`, or the notice renders at an ancestor. */
export function RouteNotFoundComponent() {
  const { boundary, homePath } = useFailedRouteFrame();
  return <ErrorNotice boundary={boundary} error={pageNotFoundError()} homePath={homePath} />;
}

/** Shows the notice that the `error` and `severity` search params name. */
export function ErrorNoticePageComponent() {
  return <ErrorNotice boundary="public" />;
}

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
