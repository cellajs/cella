import { DownloadIcon, FlameKindlingIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpenAttachmentShareResponse } from 'sdk';
import { formatBytes } from 'shared/utils/format-bytes';
import { useDownloader } from '~/hooks/use-downloader';
import type { VisitorViewProps } from '~/lib/entity-modules';
import { useSharedAttachment, useSharedAttachmentUrls } from '~/modules/attachment/query';
import { AttachmentRender } from '~/modules/attachment/render/attachment-render';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { PageSpinner, Spinner } from '~/modules/common/spinner';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';
import { Button } from '~/modules/ui/button';

type Variant = OpenAttachmentShareResponse['variants'][number];

/** A shared file as its visitor reads it: its name and size, a download of the original, and the file itself. */
export function AttachmentVisitorView(share: VisitorViewProps) {
  const { t } = useTranslation();
  const opened = useSharedAttachment(share);

  if (opened.isPending) return <PageSpinner />;
  if (opened.error?.status === 404) return <ShareOpensNothing />;
  if (opened.isError) {
    return (
      <ContentPlaceholder icon={FlameKindlingIcon} title="c:error">
        <Button variant="secondary" onClick={() => opened.refetch()}>
          {t('c:try_again')}
        </Button>
      </ContentPlaceholder>
    );
  }
  return <SharedFile file={opened.data} share={share} />;
}

function SharedFile({ file, share }: { file: OpenAttachmentShareResponse; share: VisitorViewProps }) {
  const { t } = useTranslation();
  const { download, isInProgress } = useDownloader();
  const [resignedOnError, setResignedOnError] = useState(false);

  const shown = file.variants.includes('converted') ? 'converted' : 'original';
  const signed = useSharedAttachmentUrls(share, file.id, shown === 'original' ? ['original'] : [shown, 'original']);

  const urlOf = (variant: Variant) => signed.data?.results.find((result) => result.variant === variant)?.url;
  const shownUrl = urlOf(shown);
  const originalUrl = urlOf('original');

  if (signed.error?.status === 404 || (signed.data && !shownUrl)) return <ShareOpensNothing />;

  // A file that fails to load, as one whose URL expired while the device slept, signs again once.
  const resignOnce = () => {
    if (resignedOnError) return;
    setResignedOnError(true);
    void signed.refetch();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{file.name || file.filename}</h1>
          <p className="text-muted-foreground text-sm">{formatBytes(file.size)}</p>
        </div>
        <Button variant="secondary" disabled={!originalUrl || isInProgress} onClick={() => originalUrl && download(originalUrl, file.filename)}>
          {isInProgress ? <Spinner size="sm" noDelay /> : <DownloadIcon />}
          {t('c:download')}
        </Button>
      </header>
      {/* React passes a media element's load error up its tree. */}
      <div className="relative min-h-0 flex-1" onError={resignOnce}>
        <AttachmentRender
          containerClassName="relative flex h-full items-center justify-center overflow-hidden"
          itemClassName="object-contain"
          type={(shown === 'converted' && file.convertedContentType) || file.contentType}
          url={shownUrl ?? ''}
          filename={file.filename}
          alt={file.name || file.filename}
          imagePanZoom
          showButtons
        />
      </div>
    </div>
  );
}
