// review:unreviewed

import { EyeIcon, LinkIcon, PencilIcon, ShareIcon, TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { appConfig, isSeenTracked, seenWindowMs } from 'shared';
import { attachmentKindOf } from 'shared/file-kind';
import { numberedProductTypes } from 'shared/numbered-products';
import { formatBytes } from 'shared/utils/format-bytes';
import { DeleteAttachments } from '~/modules/attachment/delete-attachments';
import { attachmentKindView } from '~/modules/attachment/helpers/attachment-kind';
import { openShareAttachmentDialog } from '~/modules/attachment/share-attachment';
import { AttachmentLink, DescriptionCell, DownloadCell, ThumbnailCell } from '~/modules/attachment/table/attachment-cells';
import { DeleteQuestion } from '~/modules/common/confirm/popconfirm';
import { productRefColumn } from '~/modules/common/copy-ref/product-ref-column';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { EditCellInput } from '~/modules/common/data-grid/edit-cell-input';
import { CellLabel, dateColumn, ellipsisColumn, SrOnlyHeader } from '~/modules/common/data-table/columns';
import type { EllipsisOption } from '~/modules/common/data-table/table-ellipsis';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { ExplainedValue } from '~/modules/common/explained-value';
import { HighlightText, MatchReason } from '~/modules/common/match-highlight/highlight-text';
import { MiddleCut } from '~/modules/common/middle-cut';
import { ShortCount } from '~/modules/common/short-count';
import { productLink } from '~/modules/entities/product-link';
import { useCan } from '~/modules/entities/use-can';
import { SeenObserver } from '~/modules/seen/seen-observer';
import { linkCopiedKey, shareLinksOn, shareStatus } from '~/modules/share/share-status';
import { SharedIcon, ShareStatusIcon } from '~/modules/share/share-status-icon';
import { actorColumn } from '~/modules/user/actor-cell';

const viewsTracked = isSeenTracked('attachment');
const numbered = numberedProductTypes.includes('attachment');

export function useAttachmentsColumns() {
  const { t } = useTranslation();

  const can = useCan();
  const canUpdate = (row: Attachment) => can('update', 'attachment', row);

  const viewsColumn: TableColumn<Attachment> = {
    key: 'viewCount',
    name: t('c:views'),
    icon: EyeIcon,
    minBreakpoint: 'md',
    width: 120,
    renderCell: ({ row, tabIndex }) => {
      if (isOutsideSeenWindow(row.createdAt)) {
        return (
          <ExplainedValue reason={t('c:views_retention_hint', { days: appConfig.retention.activityDays })} tabIndex={tabIndex} muted>
            -
          </ExplainedValue>
        );
      }
      const viewCount = row.viewCount ?? 0;
      return <ShortCount value={viewCount} className={viewCount === 0 ? 'text-muted-foreground' : undefined} />;
    },
  };

  const columns: TableColumn<Attachment>[] = [
    checkboxColumn(),
    {
      key: 'thumbnail',
      name: '',
      width: 50,
      cellClass: 'px-0',
      renderHeaderCell: () => <SrOnlyHeader label="c:preview" />,
      renderCell: ({ row, tabIndex }) => <ThumbnailCell row={row} tabIndex={tabIndex} />,
    },
    {
      key: 'name',
      name: t('c:name'),
      editable: canUpdate,
      sortable: true,
      resizable: true,
      minWidth: 180,
      editorOptions: { byCommand: true },
      renderCell: ({ row, tabIndex }) => (
        <>
          {viewsTracked && <SeenObserver row={row} />}
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <AttachmentLink row={row} size="cell-cover" tabIndex={tabIndex}>
                <CellLabel className="font-medium">
                  <HighlightText text={row.name || '-'} />
                </CellLabel>
              </AttachmentLink>
              {shareLinksOn && (
                <ShareStatusIcon row={row} onOpen={canUpdate(row) ? (triggerRef) => openShareAttachmentDialog(row, triggerRef) : undefined} />
              )}
            </span>
            <MatchReason text={row.filename} shownText={row.name} />
          </span>
        </>
      ),
      renderEditCell: ({ row, column, onRowChange }) => (
        <EditCellInput name={column.key} value={row.name} onChange={(event) => onRowChange({ ...row, name: event.target.value })} autoFocus />
      ),
    },
    ellipsisColumn<Attachment>((row) => {
      const options: EllipsisOption<Attachment>[] = [
        { label: t('c:copy_as_link'), icon: LinkIcon, copy: (row) => productLink('attachment', row), copied: (row) => t(linkCopiedKey(row)) },
      ];
      if (canUpdate(row)) options.push({ label: t('c:rename'), icon: PencilIcon, editColumn: 'name' });
      if (shareLinksOn && canUpdate(row)) {
        const shared = shareStatus(row) === 'active';
        options.push({
          label: t(shared ? 'c:shared' : 'c:share'),
          icon: shared ? SharedIcon : ShareIcon,
          onSelect: openShareAttachmentDialog,
        });
      }
      if (can('delete', 'attachment', row)) {
        options.push({
          label: t('c:delete'),
          icon: TrashIcon,
          variant: 'destructive',
          confirm: (row) => ({
            title: <DeleteQuestion resource="c:attachment" name={row.name} />,
            content: <DeleteAttachments attachments={[row]} />,
          }),
        });
      }
      return options;
    }),
    ...(numbered
      ? [
          productRefColumn<Attachment>('attachment', {
            link: (row) => productLink('attachment', row),
            copiedText: (row) => t(linkCopiedKey(row)),
          }),
        ]
      : []),
    {
      key: 'description',
      name: t('c:description'),
      minBreakpoint: 'md',
      resizable: true,
      minWidth: 200,
      placeholderValue: '-',
      renderCell: ({ row, tabIndex }) => (row.description || canUpdate(row) ? <DescriptionCell row={row} tabIndex={tabIndex} /> : null),
    },
    {
      key: 'download',
      name: '',
      width: 50,
      cellClass: 'px-0',
      renderHeaderCell: () => <SrOnlyHeader label="c:download" />,
      renderCell: ({ row, tabIndex }) => <DownloadCell row={row} tabIndex={tabIndex} />,
    },
    {
      key: 'contentType',
      name: t('c:type'),
      minBreakpoint: 'md',
      sortable: true,
      width: 112,
      renderCell: ({ row }) => t(attachmentKindView(attachmentKindOf(row.contentType, row.filename)).label),
    },
    {
      key: 'filename',
      name: t('c:filename'),
      hidden: true,
      minBreakpoint: 'md',
      resizable: true,
      minWidth: 140,
      placeholderValue: '-',
      renderCell: ({ row }) => (row.filename ? <MiddleCut text={row.filename} /> : null),
    },
    {
      key: 'size',
      name: t('c:size'),
      minBreakpoint: 'md',
      width: 100,
      placeholderValue: '-',
      // A link holds no file.
      renderCell: ({ row }) => (row.linkCard ? null : <span className="text-muted-foreground">{formatBytes(row.size)}</span>),
    },
    ...(viewsTracked ? [viewsColumn] : []),
    dateColumn('createdAt', { name: t('c:created_at') }),
    actorColumn('createdBy', { name: t('c:created_by'), hidden: true }),
    dateColumn('updatedAt', { name: t('c:updated_at'), hidden: true, sortable: false, minBreakpoint: null }),
    actorColumn('updatedBy', { name: t('c:updated_by'), hidden: true }),
  ];

  return useColumnVisibility(columns);
}

/** Views are only counted inside the unseen-count retention window; older rows read 0. */
function isOutsideSeenWindow(createdAt: string | null | undefined) {
  if (!createdAt) return false;

  const createdTime = new Date(createdAt).getTime();
  if (Number.isNaN(createdTime)) return false;

  return Date.now() - createdTime > seenWindowMs;
}
