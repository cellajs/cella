import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckIcon, ChevronDownIcon, SearchIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBase } from 'sdk';
import { appConfig, type ChannelEntityType, isChannel } from 'shared';
import { useDebounce } from '~/hooks/use-debounce';
import { useFocusByRef } from '~/hooks/use-focus-by-ref';
import { ComboboxSearchInput } from '~/modules/common/combobox-search-input';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { SearchRecentRemoveButton } from '~/modules/common/search-clear-button';
import { SearchDialogBar } from '~/modules/common/search-dialog-bar';
import { type HistoryEntry, isHistoryEntry, SearchHistoryGroup } from '~/modules/common/search-history-group';
import { SearchResultsSkeleton } from '~/modules/common/search-results-skeleton';
import type { EnrichedChannel } from '~/modules/entities/types';
import { findMembership, getCachedMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { useNavigationStore } from '~/modules/navigation/navigation-store';
import type { RecentSelection } from '~/modules/navigation/types';
import { Combobox, ComboboxEmpty, ComboboxGroup, ComboboxItem, ComboboxList, ComboboxSeparator } from '~/modules/ui/combobox';
import { ScrollArea } from '~/modules/ui/scroll-area';
import { usersListQueryOptions } from '~/modules/user/query';
import { hasUserProfiles } from '~/modules/user/use-open-user-sheet';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { useChannelListQueries } from '~/query/lists/use-channel-list-queries';
import { getChannelRoute, pageTopHashNav } from '~/utils/channel-route';
import { cn } from '~/utils/cn';
import { isTouchInteraction } from '~/utils/input-modality';
import { resolveSearchInput } from '~/utils/recent-searches';

const allSearchableEntityTypes = ['user', ...appConfig.channelEntityTypes] as const;
type SearchableEntityType = (typeof allSearchableEntityTypes)[number];
// People only while a found person has a profile to open
const searchableEntityTypes = allSearchableEntityTypes.filter((entityType) => entityType !== 'user' || hasUserProfiles());

type SearchSelection = EnrichedChannel | UserBase | HistoryEntry;

type SearchResult = EnrichedChannel | UserBase;

interface SearchResultBlockProps {
  results: SearchResult[];
  entityType: ChannelEntityType | 'user';
  label?: string;
  hideSeparator?: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Gives each row a remove button in place of the viewer's role. */
  onRemove?: (item: SearchResult) => void;
}

function SearchResultBlock({ results, entityType, label, hideSeparator, collapsed, onToggleCollapsed, onRemove }: SearchResultBlockProps) {
  const { t } = useTranslation();
  const isChannelType = isChannel(entityType);
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());

  if (!results.length) return null;

  return (
    <div className="flex w-full flex-col gap-1">
      {!hideSeparator && <ComboboxSeparator dashed />}
      <ComboboxGroup>
        <button
          type="button"
          aria-expanded={!collapsed}
          className="group/toggle group-label bg-popover hover:text-foreground sticky top-0 z-10 -ml-1 flex w-[calc(100%+0.5rem)] items-center px-4 py-2 text-xs"
          onClick={onToggleCollapsed}
        >
          {label ?? t(entityType)}
          <span className="text-faint-foreground ml-3 font-normal group-aria-expanded/toggle:hidden">{results.length}</span>
          <ChevronDownIcon className="ml-auto size-4 transition-transform group-aria-expanded/toggle:rotate-180" />
        </button>
        {results.map((item) => {
          const membership = isChannelType ? findMembership(myMemberships?.results ?? [], item.id) : null;
          return (
            <ComboboxItem
              key={item.id}
              value={item}
              data-already-member={!!membership}
              className={cn('group group/recent justify-between', collapsed && 'hidden')}
            >
              <div className="flex min-w-0 items-center gap-2">
                <EntityAvatar entity={item} className="size-8" />
                <span className="link-decoration group-data-[already-member=true]:active:link-decoration-strong truncate font-medium group-data-[already-member=true]:hover:underline">
                  <HighlightText text={item.name} />
                </span>
              </div>

              {onRemove ? (
                <SearchRecentRemoveButton onRemove={() => onRemove(item)} />
              ) : (
                membership && (
                  <span className="text-muted-foreground flex shrink-0 items-center gap-1 font-medium">
                    <CheckIcon className="text-success" />
                    {t(`c:${membership.role}`)}
                  </span>
                )
              )}
            </ComboboxItem>
          );
        })}
      </ComboboxGroup>
    </div>
  );
}

export function AppSearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  const [searchValue, setSearchValue] = useState('');
  const debouncedSearchValue = useDebounce(searchValue, 300, { immediateValue: '' });

  const collapsedTypes = useNavigationStore((state) => state.searchCollapsedTypes);
  const toggleCollapsed = useNavigationStore((state) => state.toggleSearchCollapsed);

  const recentSearches = useNavigationStore((state) => state.recentSearches);
  const saveRecentSearch = useNavigationStore((state) => state.saveRecentSearch);
  const removeRecentSearch = useNavigationStore((state) => state.removeRecentSearch);

  const recentSelections = useNavigationStore((state) => state.recentSelections);
  const saveRecentSelection = useNavigationStore((state) => state.saveRecentSelection);
  const removeRecentSelection = useNavigationStore((state) => state.removeRecentSelection);

  const { focusRef } = useFocusByRef();

  const hasQuery = debouncedSearchValue.length > 0;

  const userQuery = useInfiniteQuery({ ...usersListQueryOptions({ q: debouncedSearchValue }), enabled: hasQuery && hasUserProfiles() });

  const channelQueries = useChannelListQueries(appConfig.channelEntityTypes, { q: debouncedSearchValue }, hasQuery);
  const queries = [userQuery, ...channelQueries.map(({ query }) => query)];

  const resultsByType: Partial<Record<SearchableEntityType, (EnrichedChannel | UserBase)[]>> = {
    user: hasQuery ? (userQuery.data?.pages.flatMap((page) => page.results) ?? []) : [],
  };
  for (const { entityType, query } of channelQueries) {
    resultsByType[entityType] = hasQuery ? (query.data?.pages.flatMap((page) => page.results) ?? []) : [];
  }
  const notFound = Object.values(resultsByType).every((items) => items.length === 0);
  const firstTypeWithResults = searchableEntityTypes.find((entityType) => (resultsByType[entityType] ?? []).length > 0);
  // The debounce gap counts as loading, so the skeleton shows in place of the empty state.
  const isDebouncePending = searchValue.length > 0 && searchValue !== debouncedSearchValue;
  // Counts only with a query: an empty q shares its cache key with the default list pages, whose refetches would hold the spinner.
  const isQueryFetching = hasQuery && queries.some((query) => query.isFetching);
  const isFetching = isDebouncePending || isQueryFetching;
  const isLoading = searchValue.length > 0 && (isDebouncePending || queries.some((query) => query.isLoading));
  // Null while memberships load: every cached entry then shows, and none is pruned
  const memberships = getCachedMemberships();
  // Only what the query cache still holds, and a channel only while the viewer is a member of it
  const resolveRecent = ({ entityType, id }: RecentSelection) => {
    const item = findInCache<EnrichedChannel | UserBase>(entityType, id);
    if (item && isChannel(entityType) && memberships && !findMembership(memberships, id)) return undefined;
    return item;
  };
  const recentGroups = searchableEntityTypes.flatMap((entityType) => {
    const items = recentSelections.flatMap((entry) => (entry.entityType === entityType ? (resolveRecent(entry) ?? []) : []));
    return items.length ? [{ entityType, items }] : [];
  });
  const hasHistoryToShow = !searchValue.length && (recentSearches.length > 0 || recentGroups.length > 0);

  const openItem = (item: EnrichedChannel | UserBase) => {
    saveRecentSearch(searchValue);
    saveRecentSelection({ entityType: item.entityType, id: item.id }, (entry) => !memberships || !!resolveRecent(entry));

    if (item.entityType === 'user') navigate({ to: '.', search: (prev) => ({ ...prev, userSheetId: item.id }), resetScroll: false });
    else navigate({ ...getChannelRoute(item), ...pageTopHashNav, resetScroll: false });

    dialoger.getState().remove('search');
  };

  return (
    <Combobox<SearchSelection>
      inline
      open
      openOnInputClick={false}
      value={null}
      onValueChange={(selection) => {
        if (!selection) return;
        if (isHistoryEntry(selection)) setSearchValue(selection.value);
        else openItem(selection);
      }}
      inputValue={searchValue}
      onInputValueChange={(value) => setSearchValue(resolveSearchInput(searchValue, value, recentSearches))}
      filter={() => true}
      // On touch the keyboard's Search key would open a highlighted first result the user never chose.
      autoHighlight={!isTouchInteraction()}
    >
      {/* The results lead with size-8 avatars. The field's size-5 icon takes their center, and its text the text after them */}
      <div className="flex min-h-0 flex-col [--search-icon-size:2rem] max-sm:flex-1 sm:rounded-lg sm:shadow-2xl">
        <SearchDialogBar hasSearch={!!searchValue} onClear={() => setSearchValue('')}>
          <ComboboxSearchInput
            ref={focusRef}
            value={searchValue}
            isSearching={isFetching}
            spinnerDelay={0}
            enterKeyHint="search"
            className="h-12 pl-1.5 text-lg"
            size="lg"
            wrapClassName="h-12 flex-1 border-b-0 pl-5.5"
            placeholder={t('c:placeholder.search')}
          />
        </SearchDialogBar>
        <ScrollArea
          id="item-search"
          ref={scrollAreaRef}
          className="max-sm:flex max-sm:min-h-0 max-sm:flex-1 max-sm:flex-col sm:h-[40vh]"
          viewportClassName="max-sm:min-h-0 overscroll-none max-sm:pb-[env(safe-area-inset-bottom)]"
        >
          {!isLoading && notFound && !hasHistoryToShow && (
            <ComboboxEmpty className="h-full sm:h-[36vh]">
              <ContentPlaceholder
                icon={SearchIcon}
                title={hasQuery ? 'c:no_resource_found' : 'c:global_search.text'}
                titleOptions={{ resource: t('c:results') }}
              />
            </ComboboxEmpty>
          )}
          {isLoading && <SearchResultsSkeleton />}
          <ComboboxList className="h-full max-h-none overflow-visible" hidden={notFound ? !hasHistoryToShow : isLoading}>
            {notFound && recentGroups.length > 0 && (
              <div className="p-1 pb-0">
                {recentGroups.map(({ entityType, items }, index) => (
                  <SearchResultBlock
                    key={entityType}
                    results={items}
                    entityType={entityType}
                    label={t('c:recent_resource', { resource: t(`c:${entityType}_other`) })}
                    hideSeparator={index === 0}
                    collapsed={!!collapsedTypes[entityType]}
                    onToggleCollapsed={() => toggleCollapsed(entityType)}
                    onRemove={(item) => removeRecentSelection(item.id)}
                  />
                ))}
                {recentSearches.length > 0 && <ComboboxSeparator dashed />}
              </div>
            )}
            {notFound && recentSearches.length > 0 && <SearchHistoryGroup searches={recentSearches} onRemove={removeRecentSearch} />}
            {!notFound && (
              <SearchScope q={debouncedSearchValue}>
                <div className="p-1">
                  {searchableEntityTypes.map((entityType) => (
                    <SearchResultBlock
                      key={entityType}
                      results={resultsByType[entityType] ?? []}
                      entityType={entityType}
                      hideSeparator={entityType === firstTypeWithResults}
                      collapsed={!!collapsedTypes[entityType]}
                      onToggleCollapsed={() => toggleCollapsed(entityType)}
                    />
                  ))}
                </div>
              </SearchScope>
            )}
          </ComboboxList>
        </ScrollArea>
      </div>
    </Combobox>
  );
}
