// review:unreviewed

import { DownloadIcon, FileClockIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpenAttachmentShareResponse, PresignAttachmentShareUrlsResponse } from 'sdk';
import { formatBytes } from 'shared/utils/format-bytes';
import { ApiError } from '~/lib/api';
import type { VisitorViewProps } from '~/lib/entity-modules';
import { useSharedAttachment, useSharedAttachmentUrls } from '~/modules/attachment/query';
import { AttachmentRender } from '~/modules/attachment/render/attachment-render';
import { RenderLink } from '~/modules/attachment/render/link';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Spinner } from '~/modules/common/spinner';
import { useDownloader } from '~/modules/common/use-downloader';
import { ReadFailed } from '~/modules/share/read-failed';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';
import { VisitorRead } from '~/modules/share/visitor-read';
import { Button } from '~/modules/ui/button';

type Variant = OpenAttachmentShareResponse['variants'][number];
type Signed = PresignAttachmentShareUrlsResponse | undefined;

const urlOf = (signed: Signed, variant: Variant) => signed?.results.find((result) => result.variant === variant)?.url;

export function AttachmentVisitorView(share: VisitorViewProps) {
  const opened = useSharedAttachment(share);
  return (
    <VisitorRead query={opened}>
      {(file) => (file.linkCard ? <SharedLink title={file.name} linkCard={file.linkCard} /> : <SharedFile file={file} share={share} />)}
    </VisitorRead>
  );
}

/** A shared link holds no file to sign: the card in the response is all a visitor needs. */
function SharedLink({ title, linkCard }: { title: string; linkCard: NonNullable<OpenAttachmentShareResponse['linkCard']> }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <h1 className="sr-only">{title}</h1>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <RenderLink linkCard={linkCard} title={title} />
      </div>
    </div>
  );
}

function SharedFile({ file, share }: { file: OpenAttachmentShareResponse; share: VisitorViewProps }) {
  const { t } = useTranslation();
  const { download, isInProgress } = useDownloader();
  // Kept while newer signings arrive: a new URL restarts a video, an audio or a PDF.
  const [heldUrl, setHeldUrl] = useState<string>();
  // Blocks another retry until a URL loads: a file whose URL keeps failing is never signed in a loop.
  const [retried, setRetried] = useState(false);

  const shown = file.variants.includes('converted') ? 'converted' : 'original';
  const signed = useSharedAttachmentUrls(
    share,
    file.id,
    file.variants.filter((variant) => variant === shown || variant === 'original' || variant === 'waveform'),
  );
  const newestUrl = urlOf(signed.data, shown);
  const originalUrl = urlOf(signed.data, 'original');
  if (!heldUrl && newestUrl && !signed.isError) setHeldUrl(newestUrl);

  if (signed.error instanceof ApiError && signed.error.status === 404) return <ShareOpensNothing />;
  // The share opened but serves no file: an upload not yet on the server, or storage outside its organization.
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

  // A URL can expire while the device sleeps: on a load failure, switch to the newest URL, signed again when stale.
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
            item={{
              id: file.id,
              url: heldUrl ?? '',
              name: file.name,
              filename: file.filename,
              contentType: (shown === 'converted' && file.convertedContentType) || file.contentType,
              waveformUrl: urlOf(signed.data, 'waveform'),
            }}
            active
          />
        )}
      </div>
    </div>
  );
}
