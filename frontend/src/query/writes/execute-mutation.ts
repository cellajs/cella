// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import { queryClient } from '~/query/query-client';

/** Runs a mutation outside React, with the options its hook takes. */
export const executeMutation = <TData, TError, TVars, TContext>(
  options: UseMutationOptions<TData, TError, TVars, TContext>,
  variables: TVars,
): Promise<TData> => queryClient.getMutationCache().build(queryClient, options).execute(variables);
