// review:unreviewed

import { queryOptions, skipToken } from '@tanstack/react-query';
import { type CheckSlugData, checkSlug } from 'sdk';
import { ApiError } from '~/lib/api';

type SlugCheck = CheckSlugData['body'] & { tenantId: string };

/** Answers `'taken'` for the API's 409. Never toasts or persists: it runs while the user types, and the field shows the answer. */
export const slugAvailabilityQueryOptions = (check?: SlugCheck) =>
  queryOptions({
    queryKey: ['slugAvailability', check],
    queryFn: check
      ? async ({ signal }) => {
          const { tenantId, ...body } = check;
          try {
            await checkSlug({ path: { tenantId }, body, signal });
            return 'available' as const;
          } catch (error) {
            if (error instanceof ApiError && error.status === 409) return 'taken' as const;
            throw error;
          }
        }
      : skipToken,
    retry: false,
    meta: { persist: false, suppressGlobalErrorToast: true },
  });
