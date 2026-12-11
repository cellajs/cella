// review status:unreviewed

import { redirect } from '@tanstack/react-router';
import type { z } from 'zod';
import { meAuthQueryOptions } from '~/modules/auth/account/query';
import { toaster } from '~/modules/common/toaster/toaster';
import type { accountRouteSearchParamsSchema } from '~/modules/me/search-params-schemas';
import { toastTypeBySeverity } from '~/query/on-error';
import { queryClient } from '~/query/query-client';
import { getErrorInfo } from '~/utils/get-error-info';

/** Toasts the `error` a backend OAuth connect redirect appends, then strips it from the URL. */
export function accountBeforeLoad(search: z.output<typeof accountRouteSearchParamsSchema>): void {
  if (!search.error) return;
  const { title, message } = getErrorInfo({ errorFromQuery: search.error });
  toaster[toastTypeBySeverity[search.severity ?? 'warn']](title, { description: message || undefined });
  throw redirect({ to: '/account', search: {}, replace: true });
}

/** Paints the stored auth entry at once and revalidates it in the background. */
export async function accountLoader(): Promise<void> {
  await queryClient.query({ ...meAuthQueryOptions(), staleTime: 'static' });
  void queryClient.query(meAuthQueryOptions()).catch(() => {});
}
