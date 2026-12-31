// review:reviewed by:flipvanhaaren (2026-12-12, a013fc26)

import { SearchParamError } from '@tanstack/react-router';
import i18n from 'i18next';
import { ApiError, isNetworkError, NetworkError } from '~/lib/api';
import { isTKey, type TKey } from '~/lib/i18n-locales';

type ErrorNoticeError = ApiError | Error | null;

// Fallback error titles by HTTP status when a response lacks a typed error body (e.g., proxy errors).
const statusKeys: Partial<Record<number, TKey>> = {
  400: 'error:bad_request_action',
  401: 'error:unauthorized',
  403: 'error:forbidden',
  404: 'error:not_found',
  429: 'error:too_many_requests',
};

/** `errorFromQuery` is the error type a redirect put in the `error` search param. */
export function getErrorInfo({ error: thrown, errorFromQuery }: { error?: unknown; errorFromQuery?: string }) {
  const error = shownErrorOf(thrown);
  const key = getErrorLocaleKeys(error, errorFromQuery)
    .map((type) => `error:${type}`)
    .find(isTKey);
  const textKey = key && `${key}.text`;

  // Without an entity type, `{{resource}}` fills with nothing, like in `AppError`: no braces reach a reader.
  const options = { resource: error instanceof ApiError && error.entityType ? i18n.t(error.entityType) : '' };

  const title = key ? i18n.t(key, options) : getFallbackTitle(error);
  const text = textKey && isTKey(textKey) ? i18n.t(textKey, options) : getErrorMessage(error);

  return { title, message: text === title ? '' : text };
}

/** The error to show for a thrown value: a failed code load is a network error, and a value that is not an `Error` is none. */
export function shownErrorOf(thrown: unknown): Error | undefined {
  if (isChunkLoadFailure(thrown)) return new NetworkError(thrown.message, { cause: thrown });
  return thrown instanceof Error ? thrown : undefined;
}

/** Chrome and Firefox report a 'dynamically imported module', Safari a 'module script'. */
const isChunkLoadFailure = (error: unknown): error is TypeError =>
  error instanceof TypeError && /dynamically imported module|Importing a module script failed/.test(error.message);

/** Keys of the `error` namespace that may describe the error, most specific first. */
function getErrorLocaleKeys(error?: ErrorNoticeError, errorFromQuery?: string): string[] {
  if (!error) return [errorFromQuery || 'error'];

  if (error instanceof SearchParamError) return ['invalid_param'];

  if (!(error instanceof ApiError)) return [isNetworkError(error) ? 'network_error' : error.name];
  if (!error.type) return [];

  return error.entityType ? [`resource_${error.type}`, error.type] : [error.type];
}

function getFallbackTitle(error?: ErrorNoticeError): string {
  if (!(error instanceof ApiError)) return error?.name || i18n.t('error:error');

  return error.title ?? i18n.t(statusKeys[error.status] ?? 'error:error');
}

/** An `ApiError`'s `detail`; empty when it repeats the title, as the API sends for a type without a text. */
export function getErrorMessage(error?: ErrorNoticeError): string {
  if (!error) return '';
  if (!(error instanceof ApiError)) return error.message;

  return error.detail && error.detail !== error.title ? error.detail : '';
}

export const errorDetailRows = (error: ApiError) =>
  [
    ['c:request_id', error.instance],
    ['c:timestamp', new Date(error.timestamp ?? Date.now()).toUTCString()],
    ['c:message', error.message],
    ['c:type', error.type],
    ['c:resource_type', error.entityType],
    ['c:http_status', error.status],
    ['c:request', [error.method, error.path].filter(Boolean).join(' ')],
    ['c:severity', error.severity],
    ['c:server_version', error.version?.slice(0, 10)],
    ['c:app_version', __APP_VERSION__.slice(0, 10)],
  ] as const;

/** The rows that hold a value, one per line. */
export const errorReportText = (error: ApiError) =>
  errorDetailRows(error)
    .filter(([, value]) => value)
    .map(([label, value]) => `${i18n.t(label)}: ${value}`)
    .join('\n');
