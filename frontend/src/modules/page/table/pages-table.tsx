// review:unreviewed

import { BirdIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { foldText, matchesTerms, parseTerms } from 'shared/utils/text-match';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { CellEdit } from '~/modules/common/data-grid/types';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { reorderColumn } from '~/modules/common/data-table/reorder-column';
import { RowDragPreview } from '~/modules/common/data-table/row-drag-preview';
import { type TableBarFilters, TableBarShell, tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { expandToggleColumn } from '~/modules/common/data-table/tree/expand-toggle-column';
import { useTreeRows } from '~/modules/common/data-table/tree/use-tree-rows';
import type { ColumnState } from '~/modules/common/data-table/types';
import { FocusViewContainer } from '~/modules/common/focus-view';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { type DocPage, getDocPages, useDocPages } from '~/modules/page/docs-pages';
import type { DocEditOps } from '~/modules/page/docs-schema';
import { pagesRouteSearchParamsSchema } from '~/modules/page/search-params-schemas';
import { maxPageDepth, type PageTreeRow, pagesRowHeight } from '~/modules/page/table/page-tree';
import { usePagesColumns } from '~/modules/page/table/pages-columns';
import type { PagesRouteSearchParams } from '~/modules/page/types';
import { canEditDocs, postDocPageEdit } from '~/modules/page/utils/post-doc-page-edit';

// Module scope keeps this prop's identity stable: DataGrid's memoized rows depend on it.
const renderRowDragPreview = (row: PageTreeRow) => <RowDragPreview name={row.name} />;

interface PagesTableBarProps {
  total: number;
  searchVars: PagesRouteSearchParams;
  filters: TableBarFilters;
  columnState: ColumnState<PageTreeRow>;
}

export function PagesTableBar({ total, searchVars, filters, columnState }: PagesTableBarProps) {
  return <TableBarShell {...{ filters, searchVars, total }} viewMenu={columnState} resource="c:page" searchName="pageSearch" />;
}

/** Edits persist to frontmatter in development; production content is read-only. */
export function PagesTable() {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: pagesRouteSearchParamsSchema });

  const { q } = search;

  const indexPages = useDocPages();
  const [pages, setPages] = useState<DocPage[]>(indexPages);
  // The dev server swaps the index after each write: the new index replaces the table's optimistic copy
  const [prevIndexPages, setPrevIndexPages] = useState(indexPages);
  if (prevIndexPages !== indexPages) {
    setPrevIndexPages(indexPages);
    setPages(indexPages);
  }

  // A failed write reverts to the current index; `postDocPageEdit` raises the toast.
  const applyEdit = (id: string, patch: Partial<DocPage>, ops: DocEditOps) => {
    setPages((prev) => prev.map((page) => (page.id === id ? { ...page, ...patch } : page)));
    postDocPageEdit(id, ops).catch(() => setPages(getDocPages()));
  };

  // A `parentId` change moves files on disk (vite/docs-editor.ts); `displayOrder` rewrites the `order` field.
  const treeMutate = (id: string, ops: { displayOrder?: number; parentId?: string | null }) => {
    const patch: Partial<DocPage> = {};
    if (ops.displayOrder !== undefined) patch.displayOrder = ops.displayOrder;
    if (ops.parentId !== undefined) patch.parentId = ops.parentId;
    applyEdit(id, patch, ops);
  };

  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '' } });
  const terms = parseTerms(q);
  const filtered = terms.length
    ? pages.filter((page) =>
        matchesTerms(
          [page.name, page.description, page.keywords, page.id].map((value) => foldText(value ?? '')),
          terms,
        ),
      )
    : pages;
  // `rows` omits collapsed descendants: the header count reads `filtered.length`.
  const tree = useTreeRows(filtered, { maxDepth: maxPageDepth, mutate: treeMutate });
  const { rows } = tree;

  const columnState = usePagesColumns(
    canEditDocs
      ? reorderColumn<PageTreeRow>({
          getId: rowKeyById,
          getName: (row) => row.name,
          rowCount: rows.length,
          getPosition: tree.position,
          onMove: tree.onStep,
          onShift: tree.onShift,
        })
      : null,
    expandToggleColumn({ onToggle: tree.onToggle, rowHeight: pagesRowHeight, maxDepth: maxPageDepth }),
  );

  const onCellEdit = ({ id, name, renderMode, draft }: PageTreeRow, { columnKey }: CellEdit) => {
    const original = pages.find((page) => page.id === id);
    if (!original) return;

    if (columnKey === 'name' && name !== original.name) applyEdit(id, { name }, { title: name });
    if (columnKey === 'renderMode' && renderMode !== original.renderMode) applyEdit(id, { renderMode }, { renderMode });
    if (columnKey === 'status' && draft !== original.draft) applyEdit(id, { draft }, { draft });
  };

  return (
    <FocusViewContainer>
      <PagesTableBar total={filtered.length} searchVars={search} filters={filters} columnState={columnState} />
      <SearchScope q={q}>
        <DataTable
          {...tree.gridProps({ movable: canEditDocs })}
          rows={rows}
          rowHeight={pagesRowHeight}
          rowKeyGetter={rowKeyById}
          columns={columnState.columns}
          isFiltered={filters.isFiltered}
          onResetFilters={filters.onResetFilters}
          {...(canEditDocs && { enableDragAutoScroll: true, onCellEdit, renderRowDragPreview })}
          emptyContent={<ContentPlaceholder icon={BirdIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:page_other') }} />}
        />
      </SearchScope>
    </FocusViewContainer>
  );
}
