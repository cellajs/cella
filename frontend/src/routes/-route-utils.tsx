// review:flipvanhaaren status:reviewed (2026-12-14, 0527b428)

import { type ErrorComponentProps, useMatch, useMatches } from '@tanstack/react-router';
import { boundaryOf } from '~/lib/boundary';
import { pageNotFoundError } from '~/modules/common/error-helpers';
import { ErrorNotice } from '~/modules/common/error-notice';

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
