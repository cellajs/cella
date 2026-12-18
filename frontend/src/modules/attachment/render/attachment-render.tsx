// review:unreviewed

import { CloudOffIcon, DownloadIcon } from 'lucide-react';
import { type MouseEvent, Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { pendingUploadMessage } from '~/modules/attachment/helpers/pending-uploads';
import { resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { getFileKind, isTextFile } from '~/modules/common/file-placeholder';
import { PageSpinner, Spinner } from '~/modules/common/spinner';
import { useDownloader } from '~/modules/common/use-downloader';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { lazyNamed } from '~/utils/lazy-named';

const RenderImage = lazyNamed(() => import('~/modules/attachment/render/image'), 'RenderImage');
const RenderAudio = lazyNamed(() => import('~/modules/attachment/render/audio'), 'RenderAudio');
const RenderPDF = lazyNamed(() => import('~/modules/attachment/render/pdf'), 'RenderPDF');
const RenderText = lazyNamed(() => import('~/modules/attachment/render/text'), 'RenderText');
const RenderVideo = lazyNamed(() => import('~/modules/attachment/render/video'), 'RenderVideo');

/** Matched by substring of the content type, in this order. */
const renderKinds = ['image', 'audio', 'video', 'pdf'] as const;

export interface MediaPlayerProps {
  src: string;
  className?: string;
}

interface AttachmentRenderProps {
  item: CarouselItemData;
  /** The shown slide: it shows the zoom controls and pans with the arrow keys. */
  active?: boolean;
  className?: string;
  /** Called on a click on the empty letterbox. */
  onBackdropClick?: () => void;
}

/** Presentational only: expects an already-resolved URL. */
export function AttachmentRender({ item, active, className, onBackdropClick }: AttachmentRenderProps) {
  const { t } = useTranslation();
  const { download, isInProgress } = useDownloader();

  const { url, pendingUpload, filename, original } = item;
  const type = item.convertedContentType || item.contentType || 'image';
  const containerClassName = cn('relative flex h-full items-center justify-center overflow-hidden', className);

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
    // With `size-auto`, a click beside the placeholder in a dialog reaches the backdrop, like a click beside an image.
    <ContentPlaceholder icon={getFileKind(type).icon} title="c:download_to_view" className="size-auto">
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
      {/* A renderer that cannot load its file throws during render: this boundary keeps the failure in the viewer. */}
      <ErrorBoundary fallback={downloadPlaceholder} resetKeys={[url]}>
        <Suspense fallback={<Spinner size="lg" />}>
          {kind === 'image' && (
            <RenderImage image={url} alt={item.name || filename || t('c:attachment')} active={active} onBackdropClick={onBackdropClick} />
          )}
          {kind === 'audio' && <RenderAudio src={url} className="mx-auto -mt-48 h-20 w-[80vw]" />}
          {kind === 'video' && <RenderVideo src={url} className="mx-auto max-h-full max-w-7xl" />}
          {kind === 'pdf' && <RenderPDF file={url} className="m-auto h-full w-[95vw] max-w-280 overflow-auto" />}
          {!kind &&
            (isTextFile(type) ? (
              <RenderText src={url} filename={filename ?? ''} contentType={type} className="m-auto max-h-full w-[95vw] max-w-200" />
            ) : (
              downloadPlaceholder
            ))}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}
