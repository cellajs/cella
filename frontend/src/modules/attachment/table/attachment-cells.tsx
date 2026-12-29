// review:unreviewed

import { useNavigate } from '@tanstack/react-router';
import { CircleAlertIcon, CloudOffIcon, CloudUploadIcon, DownloadIcon, ExternalLinkIcon, LinkIcon, LoaderIcon } from 'lucide-react';
import type { MouseEvent, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { textFromDocument } from 'shared/documents/text-from-block';
import { openAttachmentDescriptionSheet } from '~/modules/attachment/attachment-description-sheet';
import { openAttachmentDialogSearch } from '~/modules/attachment/dialog/params';
import { getCloudUrl } from '~/modules/attachment/file-url';
import { isLinkAttachment, type LinkAttachment } from '~/modules/attachment/helpers/link-attachment';
import { isPendingUpload, pendingUploadMessage } from '~/modules/attachment/helpers/pending-uploads';
import { useAttachmentUrl } from '~/modules/attachment/hooks/use-attachment-url';
import { useBlobUploadStatus } from '~/modules/attachment/hooks/use-blob-upload-status';
import { MediaThumbnail } from '~/modules/attachment/media-thumbnail';
import type { UploadStatus } from '~/modules/attachment/offline/attachments-db';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { findAttachmentInCache } from '~/modules/attachment/query';
import { liveCellRef } from '~/modules/common/data-grid/utils/live-cell-ref';
import type { IconComponent } from '~/modules/common/icons/types';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { useDownloader } from '~/modules/common/use-downloader';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface AttachmentCellProps {
  row: Attachment;
  tabIndex: number;
}

const linkThumbnailClass = 'size-8 shrink-0 rounded-md transition-transform sm:group-hover/cell-button:scale-110';

export function ThumbnailCell({ row, tabIndex }: AttachmentCellProps) {
  return isLinkAttachment(row) ? <LinkCell row={row} tabIndex={tabIndex} /> : <FileThumbnailCell row={row} tabIndex={tabIndex} />;
}

/** A link's cell opens the page in a new browser tab: the row holds no file to open or save. */
function LinkCell({ row, tabIndex, download = false }: { row: LinkAttachment; tabIndex: number; download?: boolean }) {
  const { t } = useTranslation();
  const { url, image, icon } = row.linkCard;
  const picture = image ?? icon;
  const label = t('c:open_resource', { resource: t('c:link') });
  return (
    <Button
      variant="cell"
      size="cell"
      tabIndex={tabIndex}
      className="justify-center"
      aria-label={download ? label : row.name}
      {...(download && { 'data-tooltip': 'true', 'data-tooltip-content': label })}
      render={<a href={url} target="_blank" rel="noopener noreferrer" />}
    >
      {download ? (
        <ExternalLinkIcon />
      ) : picture ? (
        <img src={picture} alt="" className={cn(linkThumbnailClass, 'bg-muted object-cover')} draggable={false} />
      ) : (
        <span className={cn(linkThumbnailClass, 'bg-foreground/5 flex items-center justify-center')}>
          <LinkIcon className="size-5" />
        </span>
      )}
    </Button>
  );
}

function FileThumbnailCell({ row, tabIndex }: AttachmentCellProps) {
  const { id, filename, contentType, groupId } = row;
  const navigate = useNavigate();

  const { url } = useAttachmentUrl(row, 'thumbnail');

  const handleClick = () => {
    void navigate({ to: '.', replace: false, resetScroll: false, search: openAttachmentDialogSearch(id, groupId) });
  };

  return (
    <Button variant="cell" size="cell" tabIndex={tabIndex} className="relative justify-center" aria-label={filename} onClick={handleClick}>
      <MediaThumbnail
        name={filename}
        url={url}
        contentType={contentType}
        className="sm:group-hover/row:bg-foreground/10 transition-transform sm:group-hover/cell-button:scale-110"
      />
      <UploadStatusBadge row={row} />
    </Button>
  );
}

const uploadBadges = {
  uploading: { Icon: LoaderIcon, tooltip: 'c:uploading' },
  pending: { Icon: CloudUploadIcon, tooltip: 'c:pending_upload' },
  failed: { Icon: CircleAlertIcon, tooltip: 'c:upload_failed' },
  'local-only': { Icon: CloudOffIcon, tooltip: 'c:local_only' },
} as const satisfies Record<Exclude<UploadStatus, 'uploaded'>, { Icon: IconComponent; tooltip: string }>;

/** Shows this device's upload of the file; a file only another device holds shows in the download column. */
function UploadStatusBadge({ row }: Pick<AttachmentCellProps, 'row'>) {
  const { t } = useTranslation();
  const { status } = useBlobUploadStatus(row.id);

  // A status stored by another build has no badge.
  const badge = status === 'uploaded' ? undefined : uploadBadges[status];
  if (!badge) return null;
  const { Icon, tooltip } = badge;

  return (
    <div
      className={cn('absolute -right-0.5 -bottom-0.5 rounded-full p-0.5', status === 'failed' ? 'bg-destructive' : 'bg-muted-foreground')}
      data-tooltip="true"
      data-tooltip-content={t(tooltip)}
    >
      <Icon className={cn('text-background size-2.5', status === 'uploading' && 'animate-spin')} />
    </div>
  );
}

export function DownloadCell({ row, tabIndex }: AttachmentCellProps) {
  return isLinkAttachment(row) ? <LinkCell row={row} tabIndex={tabIndex} download /> : <FileDownloadCell row={row} tabIndex={tabIndex} />;
}

function FileDownloadCell({ row, tabIndex }: AttachmentCellProps) {
  const { t } = useTranslation();
  const { download, isInProgress } = useDownloader();
  const { hasLocalBlob } = useBlobUploadStatus(row.id);
  const pending = !hasLocalBlob && isPendingUpload(row) ? pendingUploadMessage({ uploader: row.createdBy }) : null;
  const tooltip = pending ? t(pending.key, pending.params) : t('c:download');

  const handleDownload = async () => {
    if (pending || isInProgress) return;
    try {
      await saveAttachment(row, download);
    } catch {
      toaster.error(t('error:download_failed'));
    }
  };

  return (
    <Button
      variant="cell"
      size="cell"
      tabIndex={tabIndex}
      // Not `disabled`: a disabled button shows no tooltip saying why, and it drops focus out of the grid.
      aria-disabled={!!pending || isInProgress}
      className="justify-center"
      aria-label={tooltip}
      data-tooltip="true"
      data-tooltip-content={tooltip}
      onClick={handleDownload}
    >
      {isInProgress ? (
        <Spinner size="sm" className="text-foreground-soft" noDelay />
      ) : pending ? (
        <CloudOffIcon className="text-muted-foreground" />
      ) : (
        <DownloadIcon />
      )}
    </Button>
  );
}

/** Saves the stored blob, else the cloud file; throws when neither exists. */
async function saveAttachment(row: Attachment, download: (url: string, filename: string) => Promise<unknown>) {
  const local = await attachmentStorage.createBlobUrlWithVariant(row.id, 'original', true);
  if (local) {
    try {
      await download(local.url, row.filename);
    } finally {
      URL.revokeObjectURL(local.url);
    }
    return;
  }
  const url = await getCloudUrl(row, 'original');
  if (!url) throw new Error('No cloud URL for attachment');
  await download(url, row.filename);
}

interface DescriptionCellProps {
  row: Attachment;
  /** Editors reach the sheet through the column's `onActivate`; viewers double-click the text. */
  editable: boolean;
}

/** Plain text, selectable in place; renders null when empty to show the column placeholder. */
export function DescriptionCell({ row, editable }: DescriptionCellProps) {
  const text = textFromDocument(row.description);

  if (!text) return null;

  const handleDoubleClick = editable
    ? undefined
    : (event: MouseEvent<HTMLSpanElement>) =>
        openDescriptionSheet(row.id, liveCellRef(event.currentTarget.closest<HTMLElement>('[role="gridcell"]')));

  return (
    <span
      className="text-foreground-soft group-focus-within/cell:text-foreground group-hover/cell:text-foreground flex size-full items-center"
      onDoubleClick={handleDoubleClick}
    >
      <span className="truncate">{text}</span>
    </span>
  );
}

/** A row not in the cache (an unsynced upload) has nothing to edit yet. */
export function openDescriptionSheet(attachmentId: string, cellRef: RefObject<HTMLElement | null>) {
  const attachment = findAttachmentInCache(attachmentId);
  if (!attachment) return;
  openAttachmentDescriptionSheet(attachment, cellRef);
}
