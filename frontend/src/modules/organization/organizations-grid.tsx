// review:unreviewed

import { useSearchParams } from '~/hooks/use-search-params';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { BaseEntityGrid, ChannelTile, ChannelTileMembership, EntityGridBar, gridSortDefaults, gridSortOptions } from '~/modules/entities/entity-grid';
import { type OrganizationsListParams, organizationsListQueryOptions } from '~/modules/organization/query';
import { organizationsSearchSchema } from '~/modules/organization/search-params-schemas';
import { useUserStore } from '~/modules/user/user-store';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

const sortOptions = [gridSortOptions.name, gridSortOptions.createdAt] as const;

/** A user's organizations on their profile, which keeps its search out of the URL. */
export function OrganizationsGrid({ memberUserId }: { memberUserId: string }) {
  const ofAnotherUser = useUserStore((state) => memberUserId !== state.user?.id);

  const { search: baseSearch, setSearch } = useSearchParams({
    schema: organizationsSearchSchema,
    saveDataInSearch: false,
    defaults: gridSortDefaults(sortOptions),
  });

  const search: OrganizationsListParams = { ...baseSearch, memberUserId };

  const queryOptions = organizationsListQueryOptions({ ...search, include: 'counts,members' });

  const filters = tableBarFilters({ searchVars: baseSearch, setSearch, reset: { q: '' } });

  const list = useInfiniteRows(queryOptions);

  return (
    <div className="flex h-full flex-col gap-2">
      <EntityGridBar
        queryKey={queryOptions.queryKey}
        searchVars={baseSearch}
        filters={filters}
        resource="c:organization"
        setSearch={setSearch}
        sortOptions={sortOptions}
      />

      <SearchScope q={search.q}>
        <BaseEntityGrid
          list={list}
          isFiltered={filters.isFiltered}
          onResetFilters={filters.onResetFilters}
          resource="c:organization"
          renderTile={(entity) => <ChannelTile entity={entity} membership={ofAnotherUser ? null : <ChannelTileMembership />} />}
          queryKey={queryOptions.queryKey}
        />
      </SearchScope>
    </div>
  );
}
