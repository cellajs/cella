// review:unreviewed

import { Link } from '@tanstack/react-router';
import { CircleAlertIcon, CloudOffIcon, CloudUploadIcon, DownloadIcon, ExternalLinkIcon, LinkIcon, LoaderIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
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
import { CellLabel } from '~/modules/common/data-table/columns';
import type { IconComponent } from '~/modules/common/icons/types';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { useDownloader } from '~/modules/common/use-downloader';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface AttachmentCellProps {
  row: Attachment;
  tabIndex: number;
}

/** Opens the row: a link's page in a new browser tab, a file in the viewer. */
export function AttachmentLink({ row, ...props }: ButtonProps & { row: Attachment }) {
  if (isLinkAttachment(row)) {
    return <Button variant="cell" render={<a href={row.linkCard.url} target="_blank" rel="noopener noreferrer" />} {...props} />;
  }
  return <Button variant="cell" render={<Link to="." search={openAttachmentDialogSearch(row.id, row.groupId)} resetScroll={false} />} {...props} />;
}

const linkThumbnailClass = 'size-8 shrink-0 rounded-md transition-transform sm:group-hover/cell-button:scale-110';

export function ThumbnailCell({ row, tabIndex }: AttachmentCellProps) {
  return isLinkAttachment(row) ? <LinkCell row={row} tabIndex={tabIndex} /> : <FileThumbnailCell row={row} tabIndex={tabIndex} />;
}

/** A link's row holds no file: its thumbnail and download cells both open the page. */
function LinkCell({ row, tabIndex, download = false }: { row: LinkAttachment; tabIndex: number; download?: boolean }) {
  const { t } = useTranslation();
  const { image, icon } = row.linkCard;
  const picture = image ?? icon;
  const label = t('c:open_resource', { resource: t('c:link') });
  return (
    <AttachmentLink
      row={row}
      size="cell"
      tabIndex={tabIndex}
      className="justify-center"
      aria-label={download ? `${row.name}: ${label}` : row.name}
      {...(download && { 'data-tooltip': 'true', 'data-tooltip-content': label })}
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
    </AttachmentLink>
  );
}

const uploadBadges = {
  uploading: { Icon: LoaderIcon, tooltip: 'c:uploading' },
  pending: { Icon: CloudUploadIcon, tooltip: 'c:pending_upload' },
  failed: { Icon: CircleAlertIcon, tooltip: 'c:upload_failed' },
  'local-only': { Icon: CloudOffIcon, tooltip: 'c:local_only' },
} as const satisfies Record<Exclude<UploadStatus, 'uploaded'>, { Icon: IconComponent; tooltip: string }>;

function FileThumbnailCell({ row, tabIndex }: AttachmentCellProps) {
  const { t } = useTranslation();
  const { id, filename, contentType } = row;
  const { url } = useAttachmentUrl(row, 'thumbnail');
  const { status } = useBlobUploadStatus(id);
  // A status stored by another build has no badge.
  const badge = status === 'uploaded' ? undefined : uploadBadges[status];

  return (
    <AttachmentLink
      row={row}
      size="cell"
      tabIndex={tabIndex}
      className="relative justify-center"
      aria-label={badge ? `${filename}: ${t(badge.tooltip)}` : filename}
    >
      <MediaThumbnail
        name={filename}
        url={url}
        contentType={contentType}
        className="sm:group-hover/row:bg-foreground/10 transition-transform sm:group-hover/cell-button:scale-110"
      />
      {/* This device's upload of the file; a file only another device holds shows in the download column */}
      {badge && (
        <span
          className={cn('absolute right-1.5 bottom-1 rounded-full p-0.5', status === 'failed' ? 'bg-destructive' : 'bg-muted-foreground')}
          data-tooltip="true"
          data-tooltip-content={t(badge.tooltip)}
        >
          <badge.Icon className={cn('text-background size-2.5', status === 'uploading' && 'animate-spin')} />
        </span>
      )}
    </AttachmentLink>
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
      aria-label={`${row.name}: ${tooltip}`}
      data-tooltip="true"
      data-tooltip-content={tooltip}
      onClick={handleDownload}
    >
      {isInProgress ? (
        <Spinner size="sm" className="text-foreground-soft" />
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

/** Opens the whole description, which an editor then edits there. */
export function DescriptionCell({ row, tabIndex }: AttachmentCellProps) {
  const { t } = useTranslation();
  const text = textFromDocument(row.description);

  const openDescription = (event: MouseEvent<HTMLButtonElement>) => {
    // A row not in the cache (an unsynced upload) has nothing to edit yet
    const attachment = findAttachmentInCache(row.id);
    if (attachment) openAttachmentDescriptionSheet(attachment, liveCellRef(event.currentTarget.closest<HTMLElement>('[role="gridcell"]')));
  };

  return (
    <Button
      variant="cell"
      size="cell"
      tabIndex={tabIndex}
      aria-label={text ? undefined : `${row.name}: ${t('c:description')}`}
      onClick={openDescription}
    >
      <CellLabel className={text ? undefined : 'text-muted-foreground'}>{text || '-'}</CellLabel>
    </Button>
  );
}
