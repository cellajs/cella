// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { appConfig, type ChannelEntityType } from 'shared';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { buildMenu } from '~/modules/navigation/menu-sheet/helpers/build-menu';
import { menuEntityTypes, menuItemsFromList, menuListParams } from '~/modules/navigation/menu-sheet/helpers/build-menu-from-cache';
import type { UserMenuItem } from '~/modules/navigation/types';
import { useChannelListQueries } from '~/query/lists/use-channel-list-queries';

/** Whether lists of the menu are there: a type without rows is empty only once its list has neither of these. */
export interface MenuListState {
  isLoading: boolean;
  /** A failed fetch of a list the cache does not hold. */
  error: Error | null;
  /** Fetches the failed lists again. */
  retry: () => void;
}

/** Built from the query results: the React Compiler drops update times that sit only in a dependency array. */
export function useMenu(userId: string | undefined) {
  const lists = useChannelListQueries(menuEntityTypes, menuListParams(userId ?? ''), !!userId);
  const membershipsQuery = useQuery(myMembershipsQueryOptions());

  const itemsByType = new Map<ChannelEntityType, UserMenuItem[]>(menuEntityTypes.map((entityType) => [entityType, []]));
  for (const list of lists) itemsByType.set(list.entityType, menuItemsFromList(list.query.data, membershipsQuery.data?.results ?? []));
  const menu = buildMenu(itemsByType, appConfig.menuStructure);

  /** Of these types' lists together; every type needs the memberships. */
  const listStateOf = (entityTypes: readonly ChannelEntityType[]): MenuListState => {
    const typeQueries = lists.filter(({ entityType }) => entityTypes.includes(entityType)).map(({ query }) => query);
    const queries = [membershipsQuery, ...typeQueries];
    const failed = queries.filter((query) => query.isLoadingError);
    return {
      isLoading: queries.some((query) => query.isLoading),
      error: failed.at(0)?.error ?? null,
      retry: () => failed.forEach((query) => void query.refetch()),
    };
  };

  return { menu, listStateOf };
}
