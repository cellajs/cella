// review:reviewed by:flipvanhaaren (2026-12-16, 46264af6)

import i18n from 'i18next';
import { createElement, Fragment, type ReactNode } from 'react';
import { appConfig } from 'shared';
import { isSessionLost } from 'shared/session-lost';
import { ApiError, isNetworkError } from '~/lib/api';
import { getErrorInfo, getErrorMessage } from '~/lib/get-error-info';
import { endSession } from '~/modules/auth/sign-out/end-session';
import { ApiErrorDescription } from '~/modules/common/toaster/api-error-description';
import { RetryWait } from '~/modules/common/toaster/retry-wait';
import { toaster } from '~/modules/common/toaster/toaster';
import type { QueryMeta } from '~/query/query-meta';

export const toastTypeBySeverity: Record<NonNullable<ApiError['severity']>, 'error' | 'warning' | 'info'> = {
  fatal: 'error',
  error: 'error',
  warn: 'warning',
  info: 'info',
  debug: 'info',
  trace: 'info',
};

/**
 * Global handler for API request errors; a lost session's 401 ends the session on any page.
 * @param fromMutation - A write without a response gets a toast: it may still have run on the server.
 */
export function onError(error: Error | ApiError, meta?: QueryMeta, fromMutation = false) {
  // The API client reports a request without a response.
  if (isNetworkError(error)) {
    if (fromMutation && meta?.suppressGlobalErrorToast !== true) {
      toaster.warning(i18n.t('error:write_unconfirmed'), { description: i18n.t('error:write_unconfirmed.text') });
    }
    return;
  }

  if (!(error instanceof ApiError)) return;
  const { type, instance, path, status } = error;

  // A /me probe without a valid session shows no error: it is how a guard learns that nobody is signed in.
  const probe = path === '/me' && status === 401;

  // For developers only: the server reports its own error in the trace this request carried.
  if (status >= 500) console.error('[api]', type ?? 'server_error', { instance, path, status });

  const suppress = meta?.suppressGlobalErrorToast;
  const optedOut = typeof suppress === 'function' ? suppress(error) : suppress === true;

  // For `service_unavailable` the API client shows its down alert, which lies over the toast stack.
  const skipToast = type === 'service_unavailable' || optedOut || probe;

  if (!skipToast) {
    const { title, message } = getErrorInfo({ error });

    const toastType = toastTypeBySeverity[error.severity ?? 'info'];
    toaster[toastType](title, { description: getToastDescription(error, message) });
  }

  if (!isSessionLost(error)) return;
  const currentLocation = location.pathname + location.search;

  // Omit redirect for `/` because sign-in opens the home page by default.
  void endSession('lost', { redirect: currentLocation === '/' ? undefined : currentLocation });
}

/** For severity `error`, the description adds the request id for the user to quote to support. */
function getToastDescription(error: ApiError, message: string): ReactNode {
  if (error.status === 429 && error.retryAfter) {
    const wait = createElement(RetryWait, { until: Date.now() + Number(error.retryAfter) * 1000 });
    if (error.type === 'too_many_requests' || !message) return wait;
    return createElement(Fragment, null, `${message} `, wait);
  }

  // Server only returns its raw 5xx message in development.
  const errorMessage = error.status >= 500 && appConfig.mode === 'development' ? getErrorMessage(error) : '';
  const cause = errorMessage && errorMessage !== message ? errorMessage : undefined;
  const report = error.severity === 'error' && error.instance ? error : undefined;

  if (!message && !cause && !report) return undefined;
  return createElement(ApiErrorDescription, { message, cause, report });
}
