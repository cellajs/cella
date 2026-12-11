// review status:unreviewed

import { useInfiniteQuery } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import { getChannelListQueries } from '~/lib/entity-modules';
import type { ChannelListParams } from '~/query/types';

/** Runs one hook per entry: `entityTypes` must stay constant, and the registry is complete before first render. */
export function useChannelListQueries(entityTypes: readonly ChannelEntityType[], params: ChannelListParams, enabled = true) {
  // Hooks in a loop break a React Compiler rule; the constant hook count keeps them safe
  'use no memo';
  const listQueries = getChannelListQueries();
  return entityTypes.flatMap((entityType) => {
    const listQuery = listQueries[entityType];
    return listQuery ? [{ entityType, query: useInfiniteQuery({ ...listQuery(params), enabled }) }] : [];
  });
}
