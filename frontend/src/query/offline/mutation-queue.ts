import type { QueryClient } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { entityIdsOf } from '~/query/offline/mutation-variables';

/** Avoids depending on the generic `Mutation` type. */
type MutationLike = { state: { status: string; isPaused: boolean; failureCount: number } };

/** A queued mutation whose attempt failed may have committed before its response was lost. */
export const isQueued = (mutation: MutationLike): boolean => mutation.state.status === 'pending' && mutation.state.isPaused;

/** True when the request never left the device: the only create an edit may fold into or a delete may cancel. */
export const isUnsent = (mutation: MutationLike): boolean => isQueued(mutation) && mutation.state.failureCount === 0;

export const isPending = (mutation: MutationLike): boolean => mutation.state.status === 'pending';

export function rowIdsOfMutations(
  client: QueryClient,
  entityType: ProductEntityType,
  test: (mutation: MutationLike) => boolean,
  idsOf: (variables: unknown) => string[] = entityIdsOf,
): Set<string> {
  const mutations = client.getMutationCache().findAll({ mutationKey: [entityType], predicate: test });
  return new Set(mutations.flatMap((mutation) => idsOf(mutation.state.variables)));
}

export const hasMutationOfRow = (
  client: QueryClient,
  entityType: ProductEntityType,
  entityId: string,
  test: (mutation: MutationLike) => boolean,
): boolean => rowIdsOfMutations(client, entityType, test).has(entityId);
