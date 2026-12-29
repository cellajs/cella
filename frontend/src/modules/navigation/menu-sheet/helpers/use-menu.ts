// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { appConfig, type ChannelEntityType } from 'shared';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { buildMenu } from '~/modules/navigation/menu-sheet/helpers/build-menu';
import { menuEntityTypes, menuItemsFromList, menuListParams } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import type { UserMenuItem } from '~/modules/navigation/types';
import { useChannelListQueries } from '~/query/lists/use-channel-list-queries';

/**
 * Built from the query results: the React Compiler drops update times that sit only in a dependency array.
 * `error` is set only while the menu lists nothing: rows from the lists that did load stay in use.
 */
export function useMenu(userId: string | undefined) {
  const lists = useChannelListQueries(menuEntityTypes, menuListParams(userId ?? ''), !!userId);
  const membershipsQuery = useQuery(myMembershipsQueryOptions());
  const queries = [membershipsQuery, ...lists.map(({ query }) => query)];

  const itemsByType = new Map<ChannelEntityType, UserMenuItem[]>(menuEntityTypes.map((entityType) => [entityType, []]));
  for (const list of lists) itemsByType.set(list.entityType, menuItemsFromList(list.query.data, membershipsQuery.data?.results ?? []));
  const menu = buildMenu(itemsByType, appConfig.menuStructure);

  const isLoading = queries.some((query) => query.isLoading);
  const isEmpty = [...itemsByType.values()].every((items) => !items.length);
  const error = isEmpty ? queries.find((query) => !query.data && query.error)?.error : undefined;

  return { menu, isLoading, error };
}
