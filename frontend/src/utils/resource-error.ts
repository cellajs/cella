// review:flipvanhaaren status:reviewed (2026-12-12, 92a66255)

import { t } from 'i18next';
import type { ProductEntityType } from 'shared';
import { ApiError } from '~/lib/api';
import { toaster } from '~/modules/common/toaster/toaster';
import { getErrorInfo } from '~/utils/get-error-info';

/** The mutation must opt out of the global error toast with `meta: { suppressGlobalErrorToast: true }`. */
export const createResourceError = (resource: ProductEntityType) => (type: 'create' | 'update' | 'delete', error: unknown) => {
  const reason = error instanceof ApiError && error.status < 500 ? getErrorInfo({ error }).message : '';
  toaster.error(t(`error:${type}_resource`, { resource: t(`c:${resource}`) }), { description: reason || undefined });
};
