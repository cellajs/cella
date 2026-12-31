// review:unreviewed

import { Building2Icon } from 'lucide-react';
import type { UserBase } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { BaseEntityGrid, ChannelTile, ChannelTileMembership, EntityGridBar, gridSortDefaults, gridSortOptions } from '~/modules/entities/entity-grid';
import { type OrganizationsListParams, organizationsListQueryOptions } from '~/modules/organization/query';
import { organizationsSearchSchema } from '~/modules/organization/search-params-schemas';
import { useUserStore } from '~/modules/user/user-store';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

const sortOptions = [gridSortOptions.name, gridSortOptions.createdAt] as const;

/** A user's organizations on their profile, which keeps its search out of the URL. */
export function OrganizationsGrid({ user }: { user: UserBase }) {
  const memberUserId = user.id;
  const ofAnotherUser = useUserStore((state) => memberUserId !== state.user?.id);

  const { search: baseSearch, setSearch } = useSearchParams({
    schema: organizationsSearchSchema,
    saveDataInSearch: false,
    defaults: gridSortDefaults(sortOptions),
  });

  const search: OrganizationsListParams = { ...baseSearch, memberUserId };

  const queryOptions = organizationsListQueryOptions({ ...search, include: ['counts', 'members'] });

  const filters = tableBarFilters({ searchVars: baseSearch, setSearch, reset: { q: '' } });

  const list = useInfiniteRows(queryOptions);

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Hidden for now: a profile rarely lists enough organizations to search or sort */}
      <div className="hidden">
        <EntityGridBar
          queryKey={queryOptions.queryKey}
          searchVars={baseSearch}
          filters={filters}
          resource="c:organization"
          setSearch={setSearch}
          sortOptions={sortOptions}
        />
      </div>

      <SearchScope q={search.q}>
        <BaseEntityGrid
          list={list}
          isFiltered={filters.isFiltered}
          onResetFilters={filters.onResetFilters}
          resource="c:organization"
          renderTile={(entity) => <ChannelTile entity={entity} membership={ofAnotherUser ? null : <ChannelTileMembership />} />}
          queryKey={queryOptions.queryKey}
          // Only a system admin opens a user it shares no organization with: it sees every account, but organizations as a member
          emptyContent={
            ofAnotherUser ? (
              <ContentPlaceholder
                icon={Building2Icon}
                title="c:shares_no_organization"
                titleOptions={{ name: user.name }}
                description="c:shares_no_organization.text"
              />
            ) : undefined
          }
        />
      </SearchScope>
    </div>
  );
}
