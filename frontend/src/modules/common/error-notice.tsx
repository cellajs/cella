// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { BuildingIcon, ChevronDownIcon, HouseIcon, MessageCircleQuestionMarkIcon, RefreshCwIcon } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import type { FallbackProps } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { ApiError, isNetworkError, NetworkError } from '~/lib/api';
import type { BoundaryType } from '~/lib/boundary';
import { isEmbedded } from '~/lib/embedded-context';
import { errorDetailRows, errorReportText, getErrorInfo } from '~/lib/get-error-info';
import { AppFooter } from '~/modules/common/app-footer';
import { askForHelp } from '~/modules/common/chat-support/ask-for-help';
import { CodeCopyButton } from '~/modules/common/code-copy-button';
import { Dialoger } from '~/modules/common/dialoger/dialoger';
import { Dropdowner } from '~/modules/common/dropdowner/dropdowner';
import { Button } from '~/modules/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '~/modules/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/modules/ui/collapsible';
import { reloadApp } from '~/service-worker/app-update';
import { cn } from '~/utils/cn';

interface ErrorNoticeProps {
  boundary: BoundaryType;
  /** A value that is not an `Error` counts as no error. */
  error?: unknown;
  children?: ReactNode;
  resetErrorBoundary?: () => void;
  homePath?: string;
}

/** Chrome and Firefox report a 'dynamically imported module', Safari a 'module script'. */
const isChunkLoadFailure = (error: unknown): error is TypeError =>
  error instanceof TypeError && /dynamically imported module|Importing a module script failed/.test(error.message);

/** `boundary` is the layout still standing around the notice; an embedded page gets no link out, which would lose its token. */
export function ErrorNotice({ error, children, resetErrorBoundary, boundary, homePath = '/' }: ErrorNoticeProps) {
  const { t } = useTranslation();
  const router = useRouter();
  // `location` already holds the next page while a navigation away is pending.
  const shownLocation = useRouterState({ select: (state) => state.resolvedLocation ?? state.location });
  const contactButtonRef = useRef<HTMLButtonElement>(null);
  const secondaryVariant = boundary === 'auth' ? 'glass' : 'secondary';

  const knownError = isChunkLoadFailure(error) ? new NetworkError(error.message, { cause: error }) : error instanceof Error ? error : undefined;
  const apiError = knownError instanceof ApiError ? knownError : undefined;
  const severity = knownError ? apiError?.severity : shownLocation.search.severity;
  const { title, message } = getErrorInfo({ error: knownError, errorFromQuery: shownLocation.search.error });

  const ssoConnectionId = apiError?.type === 'sso_required' ? apiError.connectionId : undefined;

  useEffect(() => router.subscribe('onBeforeRouteMount', () => resetErrorBoundary?.()), [router, resetErrorBoundary]);

  // Retries only on the switch to online: a request that fails while online must not loop.
  const unreachable = isNetworkError(knownError);
  useEffect(() => {
    if (!unreachable) return;
    return onlineManager.subscribe((online) => {
      if (!online) return;
      resetErrorBoundary?.();
      void router.invalidate();
    });
  }, [unreachable, router, resetErrorBoundary]);

  // No boundary reset: the failed route would rerun while the reload waits on a worker handover.
  const handleReload = () => void reloadApp();

  const handleGoToHome = () => {
    resetErrorBoundary?.();
    window.location.replace(homePath);
  };

  return (
    <>
      {/* At the root no layout renders the overlays the notice opens. */}
      {boundary === 'root' && (
        <>
          <Dialoger />
          <Dropdowner />
        </>
      )}
      <div ref={markAsMain} className="error-notice container flex min-h-[calc(100svh-10rem)] flex-col items-center">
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
            {apiError?.type && <ErrorDetails error={apiError} />}
            <CardFooter className="mt-8 flex-wrap justify-center gap-2 px-0 max-sm:flex-col max-sm:items-stretch sm:px-0">
              {typeof ssoConnectionId === 'string' && (
                <Button
                  render={
                    <Link to="/auth/sso/$connectionId" params={{ connectionId: ssoConnectionId }} search={{ redirect: shownLocation.pathname }} />
                  }
                >
                  <BuildingIcon />
                  {t('c:sign_in_with_resource', { resource: t('c:your_institution') })}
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
                  {!shownLocation.pathname.endsWith('/error') && severity !== 'info' && !isEmbedded && (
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

function ErrorDetails({ error }: { error: ApiError }) {
  const { t } = useTranslation();
  const [showDetails, setShowDetails] = useState(false);

  return (
    <CardContent className="text-destructive px-0 py-4 font-mono whitespace-pre-wrap sm:px-0">
      <Collapsible open={showDetails} onOpenChange={setShowDetails}>
        <CollapsibleTrigger render={<Button variant="link" size="sm" className="text-destructive flex w-full whitespace-pre-wrap" />}>
          <span>{showDetails ? t('c:hide_details') : t('c:show_details')}</span>
          <ChevronDownIcon className={cn('transition-transform duration-200', showDetails && 'rotate-180')} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="mx-auto flex w-fit items-start gap-2 pb-4">
            <div className="grid grid-cols-[auto_1fr] place-items-start gap-1 text-sm">
              {errorDetailRows(error).map(([label, value]) => (
                <Fragment key={label}>
                  <div className="justify-self-end pr-4 font-medium">{t(label)}</div>
                  <div className="wrap-anywhere">{value || '-'}</div>
                </Fragment>
              ))}
            </div>
            <CodeCopyButton value={() => errorReportText(error)} variant="ghost" className="shrink-0" />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </CardContent>
  );
}

/** The notice is the page's main landmark where no layout around it renders one. */
function markAsMain(notice: HTMLElement | null) {
  if (notice && !notice.parentElement?.closest('main')) notice.role = 'main';
}

export function errorNoticeFallback(boundary: BoundaryType) {
  return ({ error, resetErrorBoundary }: FallbackProps) => <ErrorNotice boundary={boundary} error={error} resetErrorBoundary={resetErrorBoundary} />;
}
