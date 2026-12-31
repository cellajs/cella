// review:unreviewed

import { type keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import { getChannelListQuery } from '~/lib/entity-modules';
import type { QueryMeta } from '~/query/query-meta';
import type { ChannelListParams } from '~/query/types';

interface ChannelListQueriesOptions {
  /** `inPlaceErrorMeta()` for a view that shows a failed list itself. */
  meta?: QueryMeta;
  /** `keepPreviousData` for a search that keeps its last results on screen until the next ones arrive. */
  placeholderData?: typeof keepPreviousData;
}

/** Runs one hook per entry: `entityTypes` must stay constant, and the registry is complete before first render; `enabled` may decide per type. */
export function useChannelListQueries(
  entityTypes: readonly ChannelEntityType[],
  params: ChannelListParams,
  enabled: boolean | ((entityType: ChannelEntityType) => boolean) = true,
  options: ChannelListQueriesOptions = {},
) {
  // Hooks in a loop break a React Compiler rule; the constant hook count keeps them safe
  'use no memo';
  return entityTypes.flatMap((entityType) => {
    const listQuery = getChannelListQuery(entityType);
    const runs = typeof enabled === 'function' ? enabled(entityType) : enabled;
    return listQuery ? [{ entityType, query: useInfiniteQuery({ ...listQuery(params), ...options, enabled: runs }) }] : [];
  });
}
