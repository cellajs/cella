// review status:unreviewed

import { mutationOptions } from '@tanstack/react-query';
import { type ResolveLinkCardData, type ResolveLinkCardResponse, resolveLinkCard } from 'sdk';
import type { ApiError } from '~/lib/api';
import type { MutationData } from '~/query/types';

export const linkCardKeys = { resolve: ['linkCards', 'resolve'] as const };

/** No global toast: a link without a card shows as the link, and its block says so. */
export const resolveLinkCardOptions = mutationOptions<ResolveLinkCardResponse, ApiError, MutationData<ResolveLinkCardData>>({
  mutationKey: linkCardKeys.resolve,
  mutationFn: ({ path, body }) => resolveLinkCard({ path, body }),
  meta: { suppressGlobalErrorToast: true },
});
