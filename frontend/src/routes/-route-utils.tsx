// review:reviewed by:flipvanhaaren (2026-12-14, 0527b428)

import { type ErrorComponentProps, useMatch, useMatches } from '@tanstack/react-router';
import i18n from 'i18next';
import { type ComponentType, type ReactNode, Suspense } from 'react';
import { ApiError } from '~/lib/api';
import { boundaryOf } from '~/lib/boundary';
import { getErrorInfo } from '~/lib/get-error-info';
import { ErrorNotice } from '~/modules/common/error-notice';
import { PageSpinner } from '~/modules/common/spinner';
import { pageHead } from '~/utils/app-title';

/** Severity `info`: a path that matches nothing leaves nothing to reload or report. */
const pageNotFoundError = () => new ApiError({ type: 'page_not_found', severity: 'info', status: 404, detail: i18n.t('error:page_not_found.text') });

/** Titles a page after the error it shows, unless the failed route has a title of its own. */
export function failedRouteHead({ matches }: { matches: readonly { status: string; error: unknown }[] }) {
  const failed = matches.find(({ status }) => status === 'error' || status === 'notFound');
  if (!failed) return {};
  const error = failed.status === 'notFound' ? pageNotFoundError() : failed.error;
  return pageHead(getErrorInfo({ error: error instanceof Error ? error : undefined }).title);
}

export function RouteErrorComponent({ error, reset }: ErrorComponentProps) {
  const { boundary, homePath } = useFailedRouteFrame();
  return <ErrorNotice error={error} resetErrorBoundary={reset} boundary={boundary} homePath={homePath} />;
}

function useFailedRouteFrame() {
  const routeId = useMatch({ strict: false, select: (match) => match.routeId });
  const matches = useMatches();
  const failedAt = matches.findIndex((match) => match.routeId === routeId);
  const above = matches.slice(0, failedAt);
  const homePath = matches.slice(0, failedAt + 1).findLast((match) => match.staticData.errorHome)?.staticData.errorHome;
  return { boundary: boundaryOf(above.map((match) => match.staticData)) ?? 'root', homePath };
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

/** Picks what a page shows while it suspends, nothing by default. Without it the router's own boundary shows the default spinner. */
export function withSuspense(Component: ComponentType, fallback?: ReactNode) {
  const Wrapped = () => (
    <Suspense fallback={fallback}>
      <Component />
    </Suspense>
  );
  Wrapped.displayName = `withSuspense(${Component.displayName || Component.name || 'Component'})`;
  return Wrapped;
}

export const withSuspenseSpinner = (Component: ComponentType) => withSuspense(Component, <PageSpinner />);
