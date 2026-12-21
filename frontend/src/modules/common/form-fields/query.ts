// review:unreviewed

import { queryOptions, skipToken } from '@tanstack/react-query';
import { type CheckSlugData, checkSlug } from 'sdk';

type SlugCheck = CheckSlugData['body'] & { tenantId: string };

export const slugAvailabilityQueryOptions = (check?: SlugCheck) =>
  queryOptions({
    queryKey: ['slugAvailability', check],
    queryFn: check
      ? async ({ signal }) => {
          const { tenantId, ...body } = check;
          const { available } = await checkSlug({ path: { tenantId }, body, signal });
          return available;
        }
      : skipToken,
    retry: false,
    meta: { persist: false },
  });
