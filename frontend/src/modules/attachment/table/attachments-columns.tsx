// review:unreviewed

import { EyeIcon, LinkIcon, ShareIcon, TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { appConfig, isSeenTracked, seenWindowMs } from 'shared';
import { attachmentKindOf } from 'shared/file-kind';
import { numberedProductTypes } from 'shared/numbered-products';
import { formatBytes } from 'shared/utils/format-bytes';
import { DeleteAttachments } from '~/modules/attachment/delete-attachments';
import { attachmentKindView } from '~/modules/attachment/helpers/attachment-kind';
import { openShareAttachmentDialog } from '~/modules/attachment/share-attachment';
import { DescriptionCell, DownloadCell, openDescriptionSheet, ThumbnailCell } from '~/modules/attachment/table/attachment-cells';
import { DeleteQuestion } from '~/modules/common/confirm/popconfirm';
import { ProductRef } from '~/modules/common/copy-ref/product-ref';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { EditCellInput } from '~/modules/common/data-grid/edit-cell-input';
import { dateColumn, ellipsisColumn } from '~/modules/common/data-table/columns';
import type { EllipsisOption } from '~/modules/common/data-table/table-ellipsis';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { HighlightText, MatchReason } from '~/modules/common/match-highlight/highlight-text';
import { MiddleCut } from '~/modules/common/middle-cut';
import { productLink } from '~/modules/entities/product-link';
import { useCan } from '~/modules/entities/use-can';
import { SeenObserver } from '~/modules/seen/seen-observer';
import { linkCopiedKey, shareLinksOn, shareStatus } from '~/modules/share/share-status';
import { SharedIcon, ShareStatusIcon } from '~/modules/share/share-status-icon';
import { ActorCell } from '~/modules/user/actor-cell';
import { cn } from '~/utils/cn';

const viewsTracked = isSeenTracked('attachment');
const numbered = numberedProductTypes.includes('attachment');

/** Views are only counted inside the unseen-count retention window; older rows read 0. */
const isOutsideSeenWindow = (createdAt: string | null | undefined) => {
  if (!createdAt) return false;

  const createdTime = new Date(createdAt).getTime();
  if (Number.isNaN(createdTime)) return false;

  return Date.now() - createdTime > seenWindowMs;
};

export const useAttachmentsColumns = () => {
  const { t } = useTranslation();

  const can = useCan();
  const canUpdate = (row: Attachment) => can('update', 'attachment', row);

  const viewsColumn: TableColumn<Attachment> = {
    key: 'viewCount',
    name: t('c:views'),
    minBreakpoint: 'md',
    width: 100,
    renderCell: ({ row }) => {
      const outsideSeenWindow = isOutsideSeenWindow(row.createdAt);
      const viewCount = row.viewCount ?? 0;

      return (
        <span
          className="inline-flex size-full items-center gap-2"
          {...(outsideSeenWindow && {
            'data-tooltip': 'true',
            'data-tooltip-content': t('c:views_retention_hint', { days: appConfig.retention.activityDays }),
          })}
        >
          <EyeIcon className="text-muted-foreground" />
          <span className={cn('tabular-nums', (outsideSeenWindow || viewCount === 0) && 'text-muted-foreground')}>{viewCount}</span>
        </span>
      );
    },
  };

  const numberColumn: TableColumn<Attachment> = {
    key: 'number',
    name: '#',
    // A phone's row has no room for it beside the menu, which copies the same link.
    minBreakpoint: 'sm',
    width: 64,
    renderCell: ({ row, tabIndex }) => (
      <ProductRef
        type="attachment"
        number={row.number}
        tabIndex={tabIndex}
        link={() => productLink('attachment', row)}
        copiedText={t(linkCopiedKey(row))}
      />
    ),
  };

  const columns: TableColumn<Attachment>[] = [
    checkboxColumn(),
    {
      key: 'thumbnail',
      name: '',
      width: 32,
      renderCell: ({ row, tabIndex }) => <ThumbnailCell row={row} tabIndex={tabIndex} />,
    },
    {
      key: 'name',
      name: t('c:name'),
      editable: canUpdate,
      sortable: true,
      resizable: true,
      minWidth: 180,
      renderCell: ({ row }) => (
        <>
          {viewsTracked && <SeenObserver row={row} />}
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate font-medium">
                <HighlightText text={row.name || '-'} />
              </span>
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
    ...(numbered ? [numberColumn] : []),
    {
      key: 'description',
      name: t('c:description'),
      minBreakpoint: 'md',
      resizable: true,
      minWidth: 200,
      placeholderValue: '-',
      renderCell: ({ row, isCellEditable }) => <DescriptionCell row={row} editable={isCellEditable} />,
      editable: canUpdate,
      onActivate: (row, cellRef) => openDescriptionSheet(row.id, cellRef),
    },
    {
      key: 'download',
      name: '',
      width: 32,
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
    {
      key: 'createdBy',
      name: t('c:created_by'),
      hidden: true,
      minWidth: 160,
      placeholderValue: '-',
      renderCell: ({ row, tabIndex }) => row.createdBy && <ActorCell actor={row.createdBy} tabIndex={tabIndex} />,
    },
    dateColumn('updatedAt', { name: t('c:updated'), hidden: true, sortable: false, minBreakpoint: null }),
    {
      key: 'updatedBy',
      name: t('c:updated_by'),
      hidden: true,
      width: 160,
      placeholderValue: '-',
      renderCell: ({ row, tabIndex }) => row.updatedBy && <ActorCell actor={row.updatedBy} tabIndex={tabIndex} />,
    },
  ];

  return useColumnVisibility(columns);
};
