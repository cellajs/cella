// review:flipvanhaaren status:reviewed (2026-12-12, a013fc26)

import { SearchParamError } from '@tanstack/react-router';
import i18n from 'i18next';
import { ApiError, isNetworkError } from '~/lib/api';
import { isTKey, type TKey } from '~/lib/i18n-locales';

type ErrorNoticeError = ApiError | Error | null;

/** Titles by status for an error with no type or name of its own, e.g. a proxy's answer. */
const statusKeys: Partial<Record<number, TKey>> = {
  400: 'error:bad_request_action',
  401: 'error:unauthorized_action',
  403: 'error:forbidden_action',
  404: 'error:not_found',
  429: 'error:too_many_requests',
};

const findKey = (key: string): TKey | undefined => {
  const namespaced = `error:${key}`;
  return isTKey(namespaced) ? namespaced : undefined;
};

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

  // `name` holds the server's title; without a title it holds the error's type or 'ApiError'.
  if (error.name !== 'ApiError' && error.name !== error.type) return error.name;

  const statusKey = statusKeys[error.status];
  return i18n.t(statusKey ?? 'error:error');
}

/** An `ApiError`'s `detail`; empty when its `message` only stands in for a missing `detail`. */
export function getErrorMessage(error?: ErrorNoticeError): string {
  if (!error) return '';
  if (!(error instanceof ApiError)) return error.message;

  const standIns: (string | undefined)[] = [error.type, error.name, `HTTP ${error.status}`];
  return standIns.includes(error.message) ? '' : error.message;
}

/** `errorFromQuery` is the error type a redirect put in the `error` search param. */
export const getErrorInfo = ({ error, errorFromQuery }: { error?: ErrorNoticeError; errorFromQuery?: string }) => {
  const type = getErrorLocaleKeys(error, errorFromQuery).find(findKey);
  const key = type && findKey(type);
  const textKey = type && findKey(`${type}.text`);

  // Without an entity type, `{{resource}}` fills with nothing, like in `AppError`: no braces reach a reader.
  const options = { resource: error instanceof ApiError && error.entityType ? i18n.t(error.entityType) : '' };

  const title = key ? i18n.t(key, options) : getFallbackTitle(error);

  const errorMessage = getErrorMessage(error);
  const isInfo = error instanceof ApiError && error.severity === 'info';
  const text = textKey && !isInfo ? i18n.t(textKey, options) : errorMessage;

  return { title, message: text === title ? '' : text };
};
