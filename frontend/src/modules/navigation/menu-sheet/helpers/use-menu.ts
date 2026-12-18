// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { appConfig, type ChannelEntityType } from 'shared';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { buildMenu } from '~/modules/navigation/menu-sheet/helpers/build-menu';
import { menuEntityTypes, menuItemsFromList, menuListParams } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import type { UserMenuItem } from '~/modules/navigation/types';
import { useChannelListQueries } from '~/query/lists/use-channel-list-queries';

/** Built from the query results: the React Compiler drops update times that sit only in a dependency array. */
export function useMenu(userId: string | undefined) {
  const lists = useChannelListQueries(menuEntityTypes, menuListParams(userId ?? ''), !!userId);
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());

  const itemsByType = new Map<ChannelEntityType, UserMenuItem[]>(menuEntityTypes.map((entityType) => [entityType, []]));
  for (const list of lists) itemsByType.set(list.entityType, menuItemsFromList(list.query.data, myMemberships?.results ?? []));
  const menu = buildMenu(itemsByType, appConfig.menuStructure);

  const isLoading = lists.some(({ query }) => query.isLoading);
  const error = lists.find(({ query }) => query.error)?.query.error;

  return { menu, isLoading, error };
}
