// review:unreviewed

import { Link } from '@tanstack/react-router';
import { PencilIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { enumSelectEditorOptions, RenderEnumSelect } from '~/modules/common/data-grid/cell-renderers/render-enum-select';
import { EditCellInput } from '~/modules/common/data-grid/edit-cell-input';
import { CellLabel, dateColumn, ellipsisColumn } from '~/modules/common/data-table/columns';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { docRenderModes } from '~/modules/page/docs-schema';
import { useDocSize } from '~/modules/page/table/doc-sizes';
import type { PageTreeRow } from '~/modules/page/table/page-tree';
import { canEditDocs } from '~/modules/page/utils/post-doc-page-edit';
import { RenderModeLabel } from '~/modules/page/utils/render-mode-label';
import { Badge } from '~/modules/ui/badge';
import { Button } from '~/modules/ui/button';

/** Labels for the editor; the frontmatter stores a `draft` boolean. */
const publishStatuses = ['published', 'draft'] as const;
type PublishStatus = (typeof publishStatuses)[number];

/** Past this many words a page is a candidate for splitting into child pages. */
const splitWords = 3000;

/** `reorder` is the grip column; null where pages are read-only. */
export function usePagesColumns(reorder: TableColumn<PageTreeRow> | null, expandToggle: TableColumn<PageTreeRow>) {
  const { t } = useTranslation();

  const columns: TableColumn<PageTreeRow>[] = [
    ...(reorder ? [reorder] : []),
    expandToggle,
    {
      key: 'name',
      name: t('c:title'),
      minWidth: 180,
      resizable: true,
      renderCell: ({ row, tabIndex }) => (
        <div className="flex items-center gap-2 truncate">
          <Button variant="cell" size="cell-cover" render={<Link to="/docs/page/$" tabIndex={tabIndex} params={{ _splat: row.id }} />}>
            <CellLabel className="font-medium">
              <HighlightText text={row.name} />
            </CellLabel>
          </Button>
          {/* From `md` the status column says it */}
          {row.draft && (
            <Badge variant="secondary" className="shrink-0 md:hidden">
              {t('c:draft')}
            </Badge>
          )}
          {row._hasChildren && !row._isExpanded && (
            <span
              className="text-muted-foreground relative shrink-0 text-xs"
              data-tooltip="true"
              data-tooltip-content={t('c:child_page_count', { count: row._childCount })}
            >
              {row._childCount}
            </span>
          )}
        </div>
      ),
      ...(canEditDocs && {
        editorOptions: { byCommand: true },
        renderEditCell: ({ row, column, onRowChange }) => (
          <EditCellInput name={column.key} value={row.name} onChange={(event) => onRowChange({ ...row, name: event.target.value })} autoFocus />
        ),
      }),
    },
    ...(canEditDocs ? [ellipsisColumn<PageTreeRow>(() => [{ label: t('c:rename'), icon: PencilIcon, editColumn: 'name' }])] : []),
    {
      key: 'id',
      name: t('c:path'),
      minBreakpoint: 'md',
      resizable: true,
      minWidth: 160,
      renderCell: ({ row }) => <span className="text-muted-foreground truncate font-mono text-xs">{row.id}</span>,
    },
    {
      key: 'status',
      name: t('c:status'),
      minBreakpoint: 'md',
      resizable: true,
      width: 140,
      renderCell: ({ row }) => <Badge variant={row.draft ? 'secondary' : 'outline'}>{t(`c:${row.draft ? 'draft' : 'published'}`)}</Badge>,
      ...(canEditDocs && {
        editable: true,
        editorOptions: enumSelectEditorOptions,
        renderEditCell: (props) => (
          <RenderEnumSelect<PageTreeRow, PublishStatus>
            {...props}
            options={publishStatuses}
            currentValue={props.row.draft ? 'draft' : 'published'}
            setValue={(row, value) => ({ ...row, draft: value === 'draft' })}
            renderOption={(status) => t(`c:${status}`)}
          />
        ),
      }),
    },
    {
      key: 'renderMode',
      name: t('c:render_mode'),
      minBreakpoint: 'md',
      resizable: true,
      width: 140,
      renderCell: ({ row }) => <RenderModeLabel mode={row.renderMode} />,
      ...(canEditDocs && {
        editable: true,
        editorOptions: enumSelectEditorOptions,
        renderEditCell: (props) => (
          <RenderEnumSelect
            {...props}
            options={docRenderModes}
            currentValue={props.row.renderMode}
            setValue={(row, renderMode) => ({ ...row, renderMode })}
            renderOption={(mode) => <RenderModeLabel mode={mode} />}
          />
        ),
      }),
    },
    {
      key: 'size',
      name: t('c:size'),
      minBreakpoint: 'lg',
      resizable: true,
      width: 110,
      renderCell: ({ row }) => <PageSizeCell slug={row.id} />,
    },
    { ...dateColumn('updatedAt', { name: t('c:updated_at'), sortable: false, minBreakpoint: 'lg' }), resizable: true },
  ];

  return useColumnVisibility(columns);
}

function PageSizeCell({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const size = useDocSize(slug);
  if (!size) return null;

  const format = new Intl.NumberFormat(i18n.language);
  const tooltip = {
    'data-tooltip': 'true',
    'data-tooltip-content': t('c:resource_count', { count: size.words, resource: t('c:word', { count: size.words }) }),
  };
  if (size.words > splitWords) {
    return (
      <Badge variant="warning" soft className="font-mono tabular-nums" {...tooltip}>
        {format.format(size.chars)}
      </Badge>
    );
  }
  return (
    <span className="text-muted-foreground font-mono text-xs tabular-nums" {...tooltip}>
      {format.format(size.chars)}
    </span>
  );
}
