// review:unreviewed

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeftRightIcon, BracesIcon, ChevronRightIcon, FileTextIcon, HashIcon, SearchIcon } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseTerms } from 'shared/utils/text-match';
import { scrollToSectionById } from '~/hooks/scroll-spy';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { MatchTerms } from '~/modules/common/match-highlight/match-terms';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { manyValuesFilter, oneValueFilter } from '~/modules/common/search/filter-group';
import { SearchChipsDialog } from '~/modules/common/search/search-chips-dialog';
import { SearchRowIcon } from '~/modules/common/search/search-row-icon';
import type { SearchRecent, SearchSelection } from '~/modules/common/search/types';
import { useSearchChips } from '~/modules/common/search/use-search-chips';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { MethodLabel, methodColor } from '~/modules/docs/operations/method-label';
import { StruckText } from '~/modules/docs/operations/switched-off-badge';
import { getDocsSearchClient } from '~/modules/docs/search/client';
import { docsSearchStore, useDocsSearchStore } from '~/modules/docs/search/docs-search-store';
import { type DocsFacet, type DocsSearchFilters, type DocsSearchFound, type DocsSearchResult, docsFacets } from '~/modules/docs/search/types';
import { docsSidebarSheetId } from '~/modules/docs/sidebar/docs-sidebar-sheet';
import { docsConfig } from '~/modules/page/docs-pages';
import { ComboboxGroup, ComboboxItem } from '~/modules/ui/combobox';
import { cn } from '~/utils/cn';

export const docsSearchDialogId = 'docs-search';

const methodOrder = ['get', 'post', 'put', 'patch', 'delete'];

/** The filters with a value, as a recent search keeps them. */
const chosenFilters = (filters: DocsSearchFilters): DocsSearchFilters =>
  Object.fromEntries(Object.entries(filters).filter(([, values]) => values?.length));

/** Searches docs pages and the API reference on the client: works offline. */
export function DocsSearch() {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<DocsSearchFilters>({});
  const recentSearches = useDocsSearchStore((state) => state.recentSearches);

  // Null until the first search; previous results stay visible while a new search runs
  const [found, setFound] = useState<DocsSearchFound | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  // Also runs with nothing typed: the filters count the whole index
  useEffect(() => {
    let cancelled = false;
    setIsSearching(true);
    getDocsSearchClient(queryClient)
      .then((client) => client.search(q, filters))
      .then((next) => {
        if (!cancelled) setFound(next);
      })
      .catch(() => {
        if (!cancelled) setFound(null);
      })
      .finally(() => {
        if (!cancelled) setIsSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [q, filters, queryClient]);

  const close = () => {
    overlay?.close();
    // On mobile, search opens from the sidebar sheet: close the sheet too.
    sheeter.getState().remove(docsSidebarSheetId);
  };

  const openResult = (item: DocsSearchResult) => {
    docsSearchStore.getState().saveRecentSearch({ q, filters: chosenFilters(filters) });
    void navigate({ to: item.to, params: item.params, search: item.search, hash: item.hash, resetScroll: false });
    // Queued scroll: resolves once the target section is mounted and laid out.
    if (item.hash) scrollToSectionById(item.hash);
    close();
  };

  const whereLabels = new Map([
    ['pages', docsConfig.sections.find((section) => section.id === 'pages')?.label ?? t('c:documentation')],
    ['api', docsConfig.sections.find((section) => section.id === 'apiReference')?.label ?? t('c:docs.api_reference')],
  ]);
  const kindLabels = new Map([
    ['operation', t('c:operation', { count: 2 })],
    ['schema', t('c:schema', { count: 2 })],
  ]);
  const valueLabel = (facet: DocsFacet, value: string) =>
    (facet === 'where' ? whereLabels.get(value) : facet === 'kind' ? kindLabels.get(value) : facet === 'method' ? value.toUpperCase() : value) ??
    value;

  const counts = found?.counts;
  const countedValues = (facet: DocsFacet) => Object.entries(counts?.[facet] ?? {}).map(([value, count]) => ({ value, count }));
  const setFacet = (facet: DocsFacet) => (values: string[]) => setFilters((prev) => ({ ...prev, [facet]: values }));

  const where = filters.where?.at(0);
  const whereFilter = oneValueFilter({
    key: 'where',
    label: t('c:search_in'),
    options: countedValues('where').map((option) => ({ ...option, label: valueLabel('where', option.value) })),
    value: where,
    // A filter of the other side's results goes: it would keep none
    onChange: (next) =>
      setFilters(({ section, kind, method, tag }) => ({
        where: next ? [next] : [],
        ...(next !== 'api' && { section }),
        ...(next !== 'pages' && { kind, method, tag }),
      })),
  });
  const valueFilter = (facet: DocsFacet, label: string, options: { value: string; label: string; count: number; labelClassName?: string }[]) =>
    manyValuesFilter({ key: facet, label, options, values: filters[facet] ?? [], onChange: setFacet(facet) });
  const sectionFilter = valueFilter(
    'section',
    t('c:section'),
    countedValues('section')
      .sort((a, b) => a.value.localeCompare(b.value))
      .map((option) => ({ ...option, label: option.value })),
  );
  const kindFilter = valueFilter(
    'kind',
    t('c:kind'),
    countedValues('kind').map((option) => ({ ...option, label: valueLabel('kind', option.value) })),
  );
  const methodFilter = valueFilter(
    'method',
    t('c:method'),
    countedValues('method')
      .sort((a, b) => methodRank(a.value) - methodRank(b.value))
      .map((option) => ({ ...option, label: option.value.toUpperCase(), labelClassName: cn('font-mono font-medium', methodColor(option.value)) })),
  );
  const tagFilter = valueFilter(
    'tag',
    t('c:tag'),
    countedValues('tag')
      .sort((a, b) => b.count - a.count)
      .map((option) => ({ ...option, label: option.value })),
  );

  // Kind, method and tag narrow the API reference alone, and a section the pages alone; their values go without a border
  const narrowing = where === 'api' ? [kindFilter.group, methodFilter.group, { ...tagFilter.group, rowLimit: 8 }] : [sectionFilter.group];
  const groups = [whereFilter.group, ...narrowing.map((group) => ({ ...group, isCompact: true }))].map((group) => ({ ...group, isUnlabeled: true }));
  const chips = [whereFilter, sectionFilter, kindFilter, methodFilter, tagFilter].flatMap((filter) => filter.chips);

  const search = useSearchChips({
    value: q,
    onSearch: setQ,
    onReset: () => {
      setQ('');
      setFilters({});
    },
    chips,
    groups,
  });

  const recents: SearchRecent[] = recentSearches.map((recent) => ({
    key: JSON.stringify(recent),
    text: recent.q,
    chips: docsFacets.flatMap((facet) => (recent.filters[facet] ?? []).map((value) => ({ label: valueLabel(facet, value) }))),
    onPick: () => {
      setQ(recent.q);
      setFilters(recent.filters);
    },
    onRemove: () => docsSearchStore.getState().removeRecentSearch(recent),
  }));

  const showsResults = !!q || docsFacets.some((facet) => filters[facet]?.length);
  const rows = showsResults ? (found?.rows ?? []) : [];

  return (
    <SearchChipsDialog
      {...{ search, groups, chips, recents, isSearching }}
      label={t('c:search_resource', { resource: t('c:docs') })}
      resultCount={showsResults && found ? { count: found.total, resource: 'c:result' } : undefined}
      results={
        rows.length > 0 && (
          <MatchTerms terms={parseTerms(q)}>
            <ComboboxGroup aria-label={t('c:result', { count: 2 })} className="p-1">
              {rows.map((item) => (
                <ComboboxItem key={item.id} value={{ type: 'result', onPick: () => openResult(item) } satisfies SearchSelection} className="py-2">
                  <DocsSearchRow item={item} />
                </ComboboxItem>
              ))}
            </ComboboxGroup>
          </MatchTerms>
        )
      }
      placeholder={
        showsResults &&
        !rows.length &&
        !isSearching &&
        !search.isPending && (
          <ContentPlaceholder
            icon={SearchIcon}
            title="c:no_resource_found"
            titleOptions={{ resource: t('c:result', { count: 2 }) }}
            className="sm:h-[36vh]"
          />
        )
      }
      // The rows' size-5 icon column, which the field's icon centers on
      className="[--search-icon-size:1.25rem] [--search-icon-start:1rem]"
    />
  );
}

function methodRank(method: string) {
  const index = methodOrder.indexOf(method);
  return index === -1 ? methodOrder.length : index;
}

// Centered under the page row's icon column
const treeLineClass = 'absolute left-2.5 w-px bg-muted-foreground/30';

/** Heading and text rows hang under their page row with a continuous tree line, which parts around a heading's icon. */
function DocsSearchRow({ item }: { item: DocsSearchResult }) {
  if (item.type === 'heading' || item.type === 'text') {
    return (
      <div className="relative flex w-full min-w-0 items-center gap-2">
        {item.type === 'heading' ? (
          <>
            <span aria-hidden="true" className={cn(treeLineClass, '-top-2 bottom-[calc(50%+0.625rem)]')} />
            <span aria-hidden="true" className={cn(treeLineClass, 'top-[calc(50%+0.625rem)] -bottom-2')} />
          </>
        ) : (
          <span aria-hidden="true" className={cn(treeLineClass, '-inset-y-2')} />
        )}
        <SearchRowIcon>{item.type === 'heading' && <HashIcon className="text-muted-foreground size-3.5" />}</SearchRowIcon>
        <span className={cn('truncate', item.type === 'text' && 'text-muted-foreground')}>
          <HighlightText text={item.title} />
        </span>
      </div>
    );
  }

  const LeadingIcon = item.method ? ArrowLeftRightIcon : item.type === 'schema' ? BracesIcon : FileTextIcon;
  return (
    <div className="flex w-full min-w-0 items-end gap-2">
      {/* h-5 is the title's line height: the icon and method stay level with the title under a breadcrumb */}
      <SearchRowIcon className="h-5">
        <LeadingIcon className="text-muted-foreground" />
      </SearchRowIcon>
      <div className="flex min-w-0 grow flex-col gap-0.5">
        {item.breadcrumbs.length > 0 && (
          <span className="text-muted-foreground flex items-center gap-0.5 text-xs">
            {item.breadcrumbs.map((crumb, index) => (
              <Fragment key={crumb}>
                {index > 0 && <ChevronRightIcon className="size-3" />}
                <span className="truncate">{crumb}</span>
              </Fragment>
            ))}
          </span>
        )}
        <span className="truncate font-medium">
          <StruckText struck={!!(item.deprecated || item.switchedOff)}>
            <HighlightText text={item.title} />
          </StruckText>
        </span>
      </div>
      {/* After the title: the method label's width varies, and the titles stay in one column */}
      {item.method && (
        <span className="flex h-5 items-center">
          <MethodLabel method={item.method} off={!!item.switchedOff} />
        </span>
      )}
    </div>
  );
}
