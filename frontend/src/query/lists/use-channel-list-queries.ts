// review:unreviewed

import { useInfiniteQuery } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import { getChannelListQuery } from '~/lib/entity-modules';
import type { ChannelListParams } from '~/query/types';

/** Runs one hook per entry: `entityTypes` must stay constant, and the registry is complete before first render; `enabled` may decide per type. */
export function useChannelListQueries(
  entityTypes: readonly ChannelEntityType[],
  params: ChannelListParams,
  enabled: boolean | ((entityType: ChannelEntityType) => boolean) = true,
) {
  // Hooks in a loop break a React Compiler rule; the constant hook count keeps them safe
  'use no memo';
  return entityTypes.flatMap((entityType) => {
    const listQuery = getChannelListQuery(entityType);
    const runs = typeof enabled === 'function' ? enabled(entityType) : enabled;
    return listQuery ? [{ entityType, query: useInfiniteQuery({ ...listQuery(params), enabled: runs }) }] : [];
  });
}
