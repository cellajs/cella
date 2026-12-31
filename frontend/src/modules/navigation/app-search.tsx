// review:unreviewed

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRightIcon, CheckIcon, SearchIcon } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListUsersResponse, MembershipBase, UserBase } from 'sdk';
import { hierarchy } from 'shared';
import { useOfflineShown } from '~/hooks/use-offline-shown';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { ContentPlaceholder, ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { OfflineNote } from '~/modules/common/offline-note';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { oneValueFilter } from '~/modules/common/search/filter-group';
import { SearchRecentRemoveButton } from '~/modules/common/search/search-buttons';
import { SearchChipsDialog } from '~/modules/common/search/search-chips-dialog';
import { SearchResultsSkeleton } from '~/modules/common/search/search-results-skeleton';
import { SearchRowIcon } from '~/modules/common/search/search-row-icon';
import type { ResultCount, SearchRecent, SearchSelection } from '~/modules/common/search/types';
import { useSearchChips } from '~/modules/common/search/use-search-chips';
import { getChannelRoute, pageTopHashNav } from '~/modules/entities/channel-route';
import type { EnrichedChannel } from '~/modules/entities/types';
import { findMembership, getCachedMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { findOnDevice } from '~/modules/navigation/device-search';
import { navigationStore, useNavigationStore } from '~/modules/navigation/navigation-store';
import type { RecentSelection } from '~/modules/navigation/types';
import { ComboboxGroup, ComboboxGroupLabel, ComboboxItem } from '~/modules/ui/combobox';
import { usersListQueryOptions } from '~/modules/user/query';
import { hasUserProfiles } from '~/modules/user/use-open-user-sheet';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { useChannelListQueries } from '~/query/lists/use-channel-list-queries';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { ListPage } from '~/query/types';
import { cn } from '~/utils/cn';
import { formatCount } from '~/utils/format-count';

const allSearchableEntityTypes = ['user', ...hierarchy.channelTypes] as const;
type SearchableEntityType = (typeof allSearchableEntityTypes)[number];
// People only while a found person has a profile to open
const searchableEntityTypes = allSearchableEntityTypes.filter((entityType) => entityType !== 'user' || hasUserProfiles());
const isSearchable = (entityType: string) => searchableEntityTypes.some((searchable) => searchable === entityType);

// A system admin's found people carry `sharesOrganization`; recent ones are plain users
type SearchResult = EnrichedChannel | (UserBase & Pick<ListUsersResponse['results'][number], 'sharesOrganization'>);

// A system admin finds people whose profile lists no organization: they get a group of their own after the others
const isOutside = (item: SearchResult) => 'sharesOrganization' in item && item.sharesOrganization === false;

// Rows per type while no type is picked
const groupRowCount = 5;

interface FoundQuery {
  data?: { pages: ListPage<SearchResult>[] };
  hasNextPage: boolean;
  isFetching: boolean;
  isLoading: boolean;
  error: Error | null;
  fetchNextPage: () => Promise<unknown>;
  refetch: () => Promise<unknown>;
}

/** Finds people and channels; a type narrows to one list, and a row opens what it shows. Offline it finds what the lists on this device hold. */
export function AppSearch() {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const navigate = useNavigate();

  const [q, setQ] = useState('');
  const [entityType, setEntityType] = useState<SearchableEntityType>();
  const recentSearches = useNavigationStore((state) => state.recentSearches);
  const recentSelections = useNavigationStore((state) => state.recentSelections);
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const online = useOnlineManager();
  const offlineShown = useOfflineShown();

  const hasQuery = q.length > 0;
  // Words count every type for the type row; a type picked alone lists that type
  const runsType = (type: SearchableEntityType) => isSearchable(type) && (hasQuery || type === entityType);
  const fetchesType = (type: SearchableEntityType) => online && runsType(type);

  const userQuery = useInfiniteQuery({ ...usersListQueryOptions({ q, sharedFirst: true }), enabled: fetchesType('user'), meta: inPlaceErrorMeta() });
  const channelQueries = useChannelListQueries(hierarchy.channelTypes, { q }, fetchesType, { meta: inPlaceErrorMeta() });
  // Offline no fetch runs: the lists on this device are searched
  const listOf = (type: SearchableEntityType, query: FoundQuery) =>
    foundList(type, runsType(type) && !online ? foundOnDevice(type, q) : query, runsType(type));
  const lists = [listOf('user', userQuery), ...channelQueries.map((list) => listOf(list.entityType, list.query))].filter((list) =>
    isSearchable(list.entityType),
  );
  const runningLists = lists.filter((list) => list.runs);
  const shownLists = entityType ? lists.filter((list) => list.entityType === entityType) : lists;

  const typeLabel = (type: SearchableEntityType) => t(`c:${type}_other`);
  const typeFilter = oneValueFilter({
    key: 'type',
    label: t('c:type'),
    options: lists.map((list) => ({ value: list.entityType, label: typeLabel(list.entityType), count: list.total })),
    value: entityType,
    onChange: setEntityType,
  });

  const typeGroup = { ...typeFilter.group, isUnlabeled: true };

  const search = useSearchChips({
    value: q,
    onSearch: setQ,
    onReset: () => {
      setQ('');
      setEntityType(undefined);
    },
    chips: typeFilter.chips,
    groups: [typeGroup],
  });

  // Null while memberships load: every cached recent selection shows and none is pruned
  const memberships = getCachedMemberships();
  const resolveRecent = ({ entityType, id }: RecentSelection) => {
    const item = findInCache<EnrichedChannel | UserBase>(entityType, id);
    if (item && hierarchy.isChannel(entityType) && memberships && !findMembership(memberships, id)) return undefined;
    return item;
  };
  const recentlyOpened = recentSelections.flatMap((entry) =>
    isSearchable(entry.entityType) && (!entityType || entry.entityType === entityType) ? (resolveRecent(entry) ?? []) : [],
  );

  const recents: SearchRecent[] = recentSearches.map((recent) => {
    const type = allSearchableEntityTypes.find((searchable) => recent.filters.type?.includes(searchable) && isSearchable(searchable));
    return {
      key: JSON.stringify(recent),
      text: recent.q,
      chips: type ? [{ label: typeLabel(type) }] : [],
      onPick: () => {
        setQ(recent.q);
        setEntityType(type);
      },
      onRemove: () => navigationStore.getState().removeRecentSearch(recent),
    };
  });

  const openItem = (item: EnrichedChannel | UserBase) => {
    navigationStore.getState().saveRecentSearch({ q, filters: entityType ? { type: [entityType] } : {} });
    navigationStore.getState().saveRecentSelection({ entityType: item.entityType, id: item.id }, (entry) => !memberships || !!resolveRecent(entry));

    if (item.entityType === 'user') void navigate({ to: '.', search: (prev) => ({ ...prev, userSheetId: item.id }), resetScroll: false });
    else void navigate({ ...getChannelRoute(item), ...pageTopHashNav, resetScroll: false });

    overlay?.close();
  };

  const roleOf = (item: SearchResult) =>
    hierarchy.isChannel(item.entityType) ? findMembership(myMemberships?.results ?? [], item.id)?.role : undefined;
  const resultRow = (item: SearchResult) => <ResultRow key={item.id} item={item} role={roleOf(item)} onPick={() => openItem(item)} />;

  // Typed words show results at once: the skeleton covers the typing pause
  const showsResults = !!search.query || !!entityType;
  const totals = runningLists.flatMap((list) => (list.total === undefined ? [] : [list.total]));
  const resultCount: ResultCount | undefined =
    showsResults && totals.length === runningLists.length
      ? { count: shownLists.reduce((sum, list) => sum + (list.runs ? (list.total ?? 0) : 0), 0), resource: 'c:result' }
      : undefined;
  const isLoading = showsResults && (search.isPending || runningLists.some((list) => list.isLoading));
  const failedLists = showsResults ? shownLists.filter((list) => list.error) : [];
  const failure = failedLists.at(0)?.error;
  const foundNothing = showsResults && !isLoading && shownLists.every((list) => list.items.length === 0);
  const isEmptyAtRest = !showsResults && !recents.length && !recentlyOpened.length;
  const emptyState: { title: TKey; description?: TKey } = !foundNothing
    ? { title: 'c:global_search.text' }
    : online
      ? { title: 'c:no_resource_found' }
      : { title: 'c:offline.no_device_match', description: 'c:offline.no_device_match.text' };

  const results = showsResults ? (
    <SearchScope q={q}>
      {shownLists
        .filter((list) => list.items.length > 0)
        .map((list, index) => {
          const rows = entityType ? list.items : list.items.slice(0, groupRowCount);
          const inside = rows.filter((item) => !isOutside(item));
          const outside = rows.filter(isOutside);
          const moreRow = entityType
            ? list.nextCount > 0 && <MoreRow label={t('c:show_more', { count: list.nextCount })} onPick={list.fetchNextPage} />
            : (list.total ?? 0) > groupRowCount && (
                <MoreRow
                  label={t('c:show_all_resource', { count: list.total, resource: typeLabel(list.entityType) })}
                  onPick={() => setEntityType(list.entityType)}
                />
              );

          return (
            <Fragment key={list.entityType}>
              {inside.length > 0 && (
                <ComboboxGroup
                  aria-label={entityType ? typeLabel(list.entityType) : undefined}
                  className={cn('p-1', index > 0 && 'border-t border-dashed')}
                >
                  {!entityType && (
                    <ComboboxGroupLabel>
                      {typeLabel(list.entityType)}
                      <span className="text-muted-foreground ml-2 font-normal tabular-nums">
                        {list.total !== undefined && formatCount(list.total)}
                      </span>
                    </ComboboxGroupLabel>
                  )}
                  {inside.map(resultRow)}
                  {!outside.length && moreRow}
                </ComboboxGroup>
              )}
              {outside.length > 0 && (
                <ComboboxGroup className={cn('p-1', (index > 0 || inside.length > 0) && 'border-t border-dashed')}>
                  <ComboboxGroupLabel>{t('c:outside_your_organizations')}</ComboboxGroupLabel>
                  {outside.map(resultRow)}
                  {moreRow}
                </ComboboxGroup>
              )}
            </Fragment>
          );
        })}
    </SearchScope>
  ) : null;

  return (
    <SearchChipsDialog
      search={search}
      groups={[typeGroup]}
      chips={typeFilter.chips}
      recents={recents}
      label={t('c:search')}
      resultCount={resultCount}
      isSearching={runningLists.some((list) => list.isFetching)}
      note={offlineShown ? <OfflineNote>{t('c:offline.device_results')}</OfflineNote> : undefined}
      results={results}
      recentlyOpened={
        !showsResults &&
        recentlyOpened.length > 0 && (
          <ComboboxGroup aria-label={t('c:recently_opened')} className="p-1">
            {recentlyOpened.map((item) => (
              <ResultRow
                key={item.id}
                item={item}
                onPick={() => openItem(item)}
                onRemove={() => navigationStore.getState().removeRecentSelection(item.id)}
              />
            ))}
          </ComboboxGroup>
        )
      }
      placeholder={
        isLoading && shownLists.every((list) => list.items.length === 0) ? (
          <SearchResultsSkeleton />
        ) : failure ? (
          // Also under the rows of the lists that did respond: those rows are not all there is
          <ErrorPlaceholder
            error={failure}
            size={foundNothing ? 'default' : 'sm'}
            onRetry={() => {
              for (const list of failedLists) list.refetch();
            }}
            className={cn(foundNothing && 'sm:h-[36vh]')}
          />
        ) : foundNothing || isEmptyAtRest ? (
          <ContentPlaceholder icon={SearchIcon} {...emptyState} titleOptions={{ resource: t('c:result', { count: 2 }) }} className="sm:h-[36vh]" />
        ) : null
      }
      // 2rem is the rows' avatar size: the field's icon lines up with the avatars and its text with the names
      className="[--search-icon-size:2rem] [--search-icon-start:1rem]"
    />
  );
}

/** One type's found rows; a list that does not run holds none, also when the cache has its key. */
function foundList(entityType: SearchableEntityType, query: FoundQuery, runs: boolean) {
  const pages = runs ? (query.data?.pages ?? []) : [];
  const items = pages.flatMap((page) => page.results);
  const last = pages.at(-1);
  return {
    entityType,
    runs,
    items,
    total: last?.totalSize,
    // Rows the next page adds: a page's total is above the rows read up to it while a next page exists
    nextCount: last && query.hasNextPage ? Math.min(pages[0].results.length, last.totalSize - items.length) : 0,
    isFetching: runs && query.isFetching,
    isLoading: runs && query.isLoading,
    error: runs ? query.error : null,
    fetchNextPage: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
  };
}

/** One type's rows on this device in the shape of a fetched list: one page that holds them all. */
function foundOnDevice(entityType: SearchableEntityType, q: string): FoundQuery {
  const results = findOnDevice(entityType, q);
  return {
    data: { pages: [{ results, totalSize: results.length }] },
    hasNextPage: false,
    isFetching: false,
    isLoading: false,
    error: null,
    fetchNextPage: () => Promise.resolve(),
    refetch: () => Promise.resolve(),
  };
}

interface ResultRowProps {
  item: SearchResult;
  role?: MembershipBase['role'];
  onPick: () => void;
  onRemove?: () => void;
}

function ResultRow({ item, role, onPick, onRemove }: ResultRowProps) {
  const { t } = useTranslation();

  return (
    <ComboboxItem
      value={{ type: 'result', onPick } satisfies SearchSelection}
      data-already-member={!!role}
      className="group group/recent justify-between"
    >
      <div className="flex min-w-0 items-center gap-2">
        <EntityAvatar entity={item} className="size-8" />
        <span className="link-decoration truncate font-medium group-data-[already-member=true]:hover:underline group-data-[already-member=true]:active:decoration-current">
          <HighlightText text={item.name} />
        </span>
      </div>
      {onRemove ? (
        <SearchRecentRemoveButton onRemove={onRemove} />
      ) : (
        role && (
          <span className="text-muted-foreground flex shrink-0 items-center gap-1 font-medium">
            <CheckIcon className="text-success" />
            {t(`c:${role}`)}
          </span>
        )
      )}
    </ComboboxItem>
  );
}

/** A row that acts on the search itself, such as showing a whole type. */
function MoreRow({ label, onPick }: { label: string; onPick: () => void }) {
  return (
    <ComboboxItem value={{ type: 'result', onPick } satisfies SearchSelection} className="text-muted-foreground">
      <SearchRowIcon>
        <ArrowRightIcon />
      </SearchRowIcon>
      {label}
    </ComboboxItem>
  );
}
