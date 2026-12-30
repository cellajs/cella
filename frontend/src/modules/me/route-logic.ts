// review:unreviewed

import { redirect } from '@tanstack/react-router';
import type { z } from 'zod';
import { getErrorInfo } from '~/lib/get-error-info';
import { meAuthQueryOptions } from '~/modules/auth/account/query';
import { toaster } from '~/modules/common/toaster/toaster';
import type { accountRouteSearchParamsSchema } from '~/modules/me/search-params-schemas';
import { toastTypeBySeverity } from '~/query/on-error';
import { queryClient } from '~/query/query-client';

interface AccountBeforeLoadArgs {
  search: z.infer<typeof accountRouteSearchParamsSchema>;
  preload: boolean;
}

/** Toasts the `error` a backend redirect after an identity add appends, then strips it from the URL. */
export function accountBeforeLoad({ search, preload }: AccountBeforeLoadArgs): void {
  if (!search.error) return;
  if (!preload) {
    const { title, message } = getErrorInfo({ errorFromQuery: search.error });
    toaster[toastTypeBySeverity[search.severity ?? 'warn']](title, { description: message || undefined });
  }
  throw redirect({ to: '/account', search: {}, replace: true });
}

/** Paints the stored auth entry at once and revalidates it in the background. A failed read shows in the card that needs the entry. */
export async function accountLoader(): Promise<void> {
  const stored = await queryClient.query({ ...meAuthQueryOptions(), staleTime: 'static' }).then(
    () => true,
    () => false,
  );
  if (stored) void queryClient.query(meAuthQueryOptions()).catch(() => {});
}
