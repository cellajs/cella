import { useSearchParams } from '~/hooks/use-search-params';
import { useInfiniteRows } from '~/modules/common/data-table/use-infinite-rows';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { BaseEntityGrid, ChannelTile, EntityGridBar, gridSortDefaults, gridSortOptions } from '~/modules/entities/entity-grid';
import { organizationsListQueryOptions } from '~/modules/organization/query';
import { useUserStore } from '~/modules/user/user-store';

type OrgSearch = Parameters<typeof organizationsListQueryOptions>[0];
type OrgGridSearch = { q?: string; orderBy: NonNullable<OrgSearch['orderBy']> };

const sortOptions = [gridSortOptions.name, gridSortOptions.createdAt] as const;

/** A user's organizations on their profile, which keeps its search out of the URL. */
export function OrganizationsGrid({ memberUserId }: { memberUserId: string }) {
  const ofAnotherUser = useUserStore((state) => memberUserId !== state.user?.id);

  const { search: baseSearch, setSearch } = useSearchParams<OrgGridSearch>({ saveDataInSearch: false, defaults: gridSortDefaults(sortOptions) });

  const search: OrgSearch = { ...baseSearch, memberUserId };

  const queryOptions = organizationsListQueryOptions({ ...search, include: 'counts,members' });

  const isFiltered = !!search.q;

  const { rows: entities, isLoading, isFetching, error, hasNextPage, fetchMore } = useInfiniteRows(queryOptions);

  return (
    <div className="flex h-full flex-col gap-2">
      <EntityGridBar
        queryKey={queryOptions.queryKey}
        searchVars={baseSearch}
        label="c:organization"
        entityType="organization"
        roleFilter={false}
        alwaysShow
        setSearch={setSearch}
        sortOptions={sortOptions}
      />

      <SearchScope q={search.q}>
        <BaseEntityGrid
          {...{ entities, isLoading, isFetching, error, hasNextPage, fetchMore, isFiltered }}
          label="c:organization"
          renderTile={(entity) => <ChannelTile entity={entity} hideOwnRole={ofAnotherUser} />}
          onResetFilters={() => setSearch({ q: '' })}
          queryKey={queryOptions.queryKey}
        />
      </SearchScope>
    </div>
  );
}
