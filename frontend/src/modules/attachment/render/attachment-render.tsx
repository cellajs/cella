import { CloudOffIcon, DownloadIcon } from 'lucide-react';
import { type MouseEvent, Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { useDownloader } from '~/hooks/use-downloader';
import type { CarouselItemData } from '~/modules/attachment/attachments-carousel';
import { getFileIcon, isTextFile } from '~/modules/attachment/file-placeholder';
import { type PendingUpload, pendingUploadMessage } from '~/modules/attachment/helpers/pending-uploads';
import { resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { PageSpinner, Spinner } from '~/modules/common/spinner';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { lazyNamed } from '~/utils/lazy-named';

const RenderImage = lazyNamed(() => import('~/modules/attachment/render/image'), 'RenderImage');
const RenderAudio = lazyNamed(() => import('~/modules/attachment/render/audio'), 'RenderAudio');
const RenderPDF = lazyNamed(() => import('~/modules/attachment/render/pdf'), 'RenderPDF');
const RenderText = lazyNamed(() => import('~/modules/attachment/render/text'), 'RenderText');
const RenderVideo = lazyNamed(() => import('~/modules/attachment/render/video'), 'RenderVideo');

/** The renderers, matched by substring of the content type in this order; a text file reads as text, and any other type gets the download placeholder. */
const renderKinds = ['image', 'audio', 'video', 'pdf'] as const;

export interface MediaPlayerProps {
  src: string;
  className?: string;
}

interface AttachmentRenderProps extends Pick<CarouselItemData, 'original'> {
  type: string;
  url: string;
  pendingUpload?: PendingUpload;
  /** Save name for the download placeholder. */
  filename?: string;
  alt?: string;
  imagePanZoom?: boolean;
  showButtons?: boolean;
  itemClassName?: string;
  containerClassName?: string;
  /** Called on a click on the empty letterbox; also sizes the media to its content. */
  onBackdropClick?: () => void;
}

/** Presentational only: expects an already-resolved URL. */
export function AttachmentRender({
  url,
  pendingUpload,
  type,
  filename,
  original,
  alt,
  showButtons,
  imagePanZoom,
  itemClassName,
  containerClassName,
  onBackdropClick,
}: AttachmentRenderProps) {
  const { t } = useTranslation();
  const { download, isInProgress } = useDownloader();

  if (pendingUpload) {
    const { key, params } = pendingUploadMessage(pendingUpload);
    return (
      <div className={containerClassName}>
        <ContentPlaceholder icon={CloudOffIcon} title={key} titleOptions={params} />
      </div>
    );
  }

  if (!url) return <PageSpinner />;

  const kind = renderKinds.find((renderKind) => type.includes(renderKind));

  // Only the container itself is the backdrop: clicks on media or controls bubble here but fail the target check.
  const handleBackdropClick = onBackdropClick
    ? (event: MouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) onBackdropClick();
      }
    : undefined;

  const downloadPlaceholder = (
    // A click beside it in a dialog reaches the backdrop, as one beside an image does.
    <ContentPlaceholder icon={getFileIcon(type)} title="c:download_to_view" className={onBackdropClick ? 'size-auto' : undefined}>
      <Button
        variant="secondary"
        className="mt-4"
        disabled={isInProgress}
        onClick={() => download(original ? resolveOriginalFileUrl(original, original.context) : url, filename)}
      >
        {isInProgress ? <Spinner size="sm" noDelay /> : <DownloadIcon />}
        <span>{t('c:download')}</span>
      </Button>
    </ContentPlaceholder>
  );

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop dismiss is a mouse affordance; ESC closes the dialog for keyboard users
    <div className={containerClassName} onClick={handleBackdropClick}>
      {/* A renderer that cannot load its file throws during render (react-pdf loads through Suspense); this keeps the failure inside the viewer. */}
      <ErrorBoundary fallback={downloadPlaceholder} resetKeys={[url]}>
        <Suspense fallback={<Spinner size="lg" />}>
          {kind === 'image' &&
            (imagePanZoom ? (
              <RenderImage image={url} alt={alt} imageClassName={itemClassName} showButtons={showButtons} onBackdropClick={onBackdropClick} />
            ) : (
              <img src={url} alt={alt} className={cn(onBackdropClick ? 'max-h-full max-w-full' : 'size-full', itemClassName)} />
            ))}
          {kind === 'audio' && <RenderAudio src={url} className="mx-auto -mt-48 h-20 w-[80vw]" />}
          {kind === 'video' && <RenderVideo src={url} className="mx-auto max-h-full max-w-7xl" />}
          {kind === 'pdf' && <RenderPDF file={url} className="m-auto h-full w-[95vw] max-w-280 overflow-auto" />}
          {!kind && (isTextFile(type) ? <RenderText src={url} className="m-auto max-h-full w-[95vw] max-w-200" /> : downloadPlaceholder)}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}
