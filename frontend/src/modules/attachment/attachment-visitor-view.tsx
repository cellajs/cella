import { DownloadIcon, FileClockIcon, FlameKindlingIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpenAttachmentShareResponse, PresignAttachmentShareUrlsResponse } from 'sdk';
import { formatBytes } from 'shared/utils/format-bytes';
import { useDownloader } from '~/hooks/use-downloader';
import { ApiError } from '~/lib/api';
import type { VisitorViewProps } from '~/lib/entity-modules';
import { useSharedAttachment, useSharedAttachmentUrls } from '~/modules/attachment/query';
import { AttachmentRender } from '~/modules/attachment/render/attachment-render';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { PageSpinner, Spinner } from '~/modules/common/spinner';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';
import { Button } from '~/modules/ui/button';

type Variant = OpenAttachmentShareResponse['variants'][number];
type Signed = PresignAttachmentShareUrlsResponse | undefined;

const urlOf = (signed: Signed, variant: Variant) => signed?.results.find((result) => result.variant === variant)?.url;

function ReadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <ContentPlaceholder icon={FlameKindlingIcon} title="c:error">
      <Button variant="secondary" onClick={onRetry}>
        {t('c:try_again')}
      </Button>
    </ContentPlaceholder>
  );
}

/** A shared file as its visitor reads it: its name and size, a download of the original, and the file itself. */
export function AttachmentVisitorView(share: VisitorViewProps) {
  const opened = useSharedAttachment(share);

  if (opened.isPending) return <PageSpinner />;
  if (opened.error instanceof ApiError && opened.error.status === 404) return <ShareOpensNothing />;
  if (opened.isError) return <ReadFailed onRetry={() => opened.refetch()} />;
  return <SharedFile file={opened.data} share={share} />;
}

function SharedFile({ file, share }: { file: OpenAttachmentShareResponse; share: VisitorViewProps }) {
  const { t } = useTranslation();
  const { download, isInProgress } = useDownloader();
  // The URL the renderer shows, kept while newer signings arrive: a new URL restarts a video, an audio or a PDF.
  const [heldUrl, setHeldUrl] = useState<string>();
  // Set by a retry until its URL loads: a file whose retried URL fails too stays as it is, never signed in a loop.
  const [retried, setRetried] = useState(false);

  const shown = file.variants.includes('converted') ? 'converted' : 'original';
  const signed = useSharedAttachmentUrls(share, file.id, shown === 'original' ? ['original'] : [shown, 'original']);
  const newestUrl = urlOf(signed.data, shown);
  const originalUrl = urlOf(signed.data, 'original');
  if (!heldUrl && newestUrl && !signed.isError) setHeldUrl(newestUrl);

  if (signed.error instanceof ApiError && signed.error.status === 404) return <ShareOpensNothing />;
  // The share opened and its file is not served: an upload that has not reached the server, or storage outside its organization.
  const unserved = Boolean(signed.data) && !newestUrl && !heldUrl;
  if (!heldUrl && signed.isError) {
    return (
      <ReadFailed
        onRetry={() => {
          setRetried(false);
          void signed.refetch();
        }}
      />
    );
  }

  // A URL that fails to load, as one that expired while the device slept, gives way to the newest, signed again when stale.
  const retry = async () => {
    if (retried) return;
    setRetried(true);
    const newest = newestUrl !== heldUrl && !signed.isStale ? signed : await signed.refetch();
    setHeldUrl(newest.isError ? undefined : urlOf(newest.data, shown));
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
      {/* React passes a media element's load and its failure up its tree. */}
      <div className="relative min-h-0 flex-1" onError={retry} onLoad={() => setRetried(false)} onLoadedData={() => setRetried(false)}>
        {unserved ? (
          <ContentPlaceholder icon={FileClockIcon} title="c:share.file_unavailable">
            <p className="text-muted-foreground max-w-sm text-sm">{t('c:share.file_unavailable.text')}</p>
          </ContentPlaceholder>
        ) : (
          <AttachmentRender
            containerClassName="relative flex h-full items-center justify-center overflow-hidden"
            itemClassName="object-contain"
            type={(shown === 'converted' && file.convertedContentType) || file.contentType}
            url={heldUrl ?? ''}
            filename={file.filename}
            alt={file.name || file.filename}
            imagePanZoom
            showButtons
          />
        )}
      </div>
    </div>
  );
}
