import { onlineManager } from '@tanstack/react-query';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { BuildingIcon, ChevronUpIcon, HouseIcon, MessageCircleQuestionMarkIcon, RefreshCwIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import type { FallbackProps } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { ApiError, isNetworkError, NetworkError } from '~/lib/api';
import type { BoundaryType } from '~/lib/boundary';
import { isEmbedded } from '~/lib/embedded-context';
import { AppFooter } from '~/modules/common/app/app-footer';
import { Dialoger } from '~/modules/common/dialoger/provider';
import { Dropdowner } from '~/modules/common/dropdowner/provider';
import { askForHelp } from '~/modules/common/error-helpers';
import { collapseMotion } from '~/modules/common/motion-presets';
import { Button } from '~/modules/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '~/modules/ui/card';
import { reloadApp } from '~/utils/app-update';
import { cn } from '~/utils/cn';
import { getErrorInfo } from '~/utils/get-error-info';

interface ErrorNoticeProps {
  boundary: BoundaryType;
  /** As a boundary hands it over; a value that is no `Error` reads as none. */
  error?: unknown;
  children?: ReactNode;
  resetErrorBoundary?: () => void;
  homePath?: string;
}

/** A route chunk the browser could not load, as offline: Chrome and Firefox name a dynamically imported module, Safari a module script. */
const isChunkLoadFailure = (error: unknown): error is TypeError =>
  error instanceof TypeError && /dynamically imported module|Importing a module script failed/.test(error.message);

const errorDetailRows = (error: ApiError) =>
  [
    ['c:request_id', error.instance],
    // A server error carries the moment it was raised; one made in the browser shows the time it renders.
    ['c:timestamp', new Date(error.timestamp ?? Date.now()).toUTCString()],
    ['c:message', error.message],
    ['c:type', error.type],
    ['c:resource_type', error.entityType],
    ['c:http_status', error.status],
    ['c:severity', error.severity],
    // A rollout mismatch reads at a glance: both releases cut to the ten characters deploy logs print
    ['c:server_version', error.version?.slice(0, 10)],
    ['c:app_version', __APP_VERSION__.slice(0, 10)],
  ] as const;

/**
 * `boundary` names the layout still standing around the notice, and so what the notice brings itself: root (none:
 * the overlay hosts and the footer), public (the public layout: the footer), auth (the auth layout: the footer, and
 * glass secondary actions on its gradient), app (the app layout: nothing). On an embedded page it offers no way out
 * of the frame: no home and no footer, whose links lead to the app's other pages, and no reload, after which the frame
 * holds no token and asks to be opened again.
 * Without an `error`, the route's `error` and `severity` search params name it.
 */
export function ErrorNotice({ error, children, resetErrorBoundary, boundary, homePath = '/' }: ErrorNoticeProps) {
  const { t } = useTranslation();
  const router = useRouter();
  // The search of the page on screen: while a navigation away is pending, `location` already holds the next page's.
  const errorFromQuery = useRouterState({ select: (state) => (state.resolvedLocation ?? state.location).search.error });
  const severityFromQuery = useRouterState({ select: (state) => (state.resolvedLocation ?? state.location).search.severity });
  const contactButtonRef = useRef<HTMLButtonElement>(null);
  const secondaryVariant = boundary === 'auth' ? 'glass' : 'secondary';

  const [showDetails, setShowDetails] = useState(false);

  // A route chunk that could not load shows the notice of a request without an answer: both wait for the connection.
  const knownError = isChunkLoadFailure(error) ? new NetworkError(error.message, { cause: error }) : error instanceof Error ? error : undefined;
  // Only an API error carries a severity, request details and a connection to sign in through
  const apiError = knownError instanceof ApiError ? knownError : undefined;
  const severity = knownError ? apiError?.severity : severityFromQuery;
  const { title, message } = getErrorInfo({ error: knownError, errorFromQuery });

  // A tenant that requires signing in through an institution names the connection; its entry page takes it from here.
  const ssoConnectionId = apiError?.type === 'sso_required' ? apiError.connectionId : undefined;

  // Reset before a route change so the error state is not retained
  useEffect(() => router.subscribe('onBeforeRouteMount', () => resetErrorBoundary?.()), [router, resetErrorBoundary]);

  // A page that failed for want of a connection loads again once the app is back online; only the change retries, so a
  // request that fails while online does not loop.
  const unreachable = isNetworkError(knownError);
  useEffect(() => {
    if (!unreachable) return;
    return onlineManager.subscribe((online) => {
      if (!online) return;
      resetErrorBoundary?.();
      void router.invalidate();
    });
  }, [unreachable, router, resetErrorBoundary]);

  // No boundary reset: the reload can wait on a worker handover, and a reset would rerun the failed route meanwhile
  const handleReload = () => void reloadApp();

  const handleGoToHome = () => {
    resetErrorBoundary?.();
    window.location.replace(homePath);
  };

  return (
    <>
      {/* At the root no layout is left to host what the notice and its footer open */}
      {boundary === 'root' && (
        <>
          <Dialoger />
          <Dropdowner />
        </>
      )}
      <div className="error-notice container flex min-h-[calc(100svh-10rem)] flex-col items-center">
        <div className="m-auto">
          <Card className="mt-8 w-[80vw] max-w-[80vw] border-none bg-transparent sm:w-160">
            <CardHeader className="px-0 text-center sm:px-0">
              <CardTitle level={1} className="mb-2 justify-center text-2xl font-normal">
                {title}
              </CardTitle>
              <CardDescription className="text-foreground text-base">
                <span className="block">{message}</span>
                <span className="mt-2 block">
                  {severity === 'warn' && t('error:contact_mistake')}
                  {severity === 'error' && t('error:try_again_later')}
                </span>
              </CardDescription>
            </CardHeader>
            {apiError?.type && (
              <CardContent className="text-destructive px-0 py-4 font-mono whitespace-pre-wrap sm:px-0">
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => setShowDetails((prev) => !prev)}
                  className="text-destructive flex w-full whitespace-pre-wrap"
                >
                  <span>{showDetails ? t('c:hide_details') : t('c:show_details')}</span>
                  <ChevronUpIcon className={cn('transition-transform', !showDetails && 'rotate-180')} />
                </Button>

                <AnimatePresence>
                  {showDetails && (
                    <motion.div {...collapseMotion} className="overflow-hidden">
                      <div className="mx-auto grid w-fit grid-cols-[auto_1fr] place-items-start gap-1 pb-4 text-sm">
                        {errorDetailRows(apiError).map(([label, value]) => (
                          <Fragment key={label}>
                            <div className="justify-self-end pr-4 font-medium">{t(label)}</div>
                            <div className="wrap-anywhere">{value || '-'}</div>
                          </Fragment>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </CardContent>
            )}
            <CardFooter className="mt-8 flex-wrap justify-center gap-2 px-0 max-sm:flex-col max-sm:items-stretch sm:px-0">
              {typeof ssoConnectionId === 'string' && (
                <Button
                  render={<Link to="/auth/sso/$connectionId" params={{ connectionId: ssoConnectionId }} search={{ redirect: location.pathname }} />}
                >
                  <BuildingIcon />
                  {t('c:sign_in_with_your_institution')}
                </Button>
              )}
              {children || (
                <>
                  {!isEmbedded && (
                    <Button onClick={handleGoToHome} variant={secondaryVariant}>
                      <HouseIcon />
                      {t('c:home')}
                    </Button>
                  )}
                  {!location.pathname.endsWith('/error') && severity !== 'info' && !isEmbedded && (
                    <Button onClick={handleReload}>
                      <RefreshCwIcon />
                      {t('c:reload')}
                    </Button>
                  )}
                </>
              )}
              {severity && ['warn', 'error'].includes(severity) && (
                <Button ref={contactButtonRef} variant={secondaryVariant} onClick={() => askForHelp(contactButtonRef)}>
                  <MessageCircleQuestionMarkIcon />
                  {t('c:contact_support')}
                </Button>
              )}
            </CardFooter>
          </Card>
          {boundary !== 'app' && !isEmbedded && <AppFooter className="mt-10 items-center" />}
        </div>
      </div>
    </>
  );
}

/** The `fallbackRender` of an error boundary inside the `boundary` layout. */
export function errorNoticeFallback(boundary: BoundaryType) {
  return ({ error, resetErrorBoundary }: FallbackProps) => <ErrorNotice boundary={boundary} error={error} resetErrorBoundary={resetErrorBoundary} />;
}
