// review:unreviewed

import { CheckIcon, ChevronUpIcon, DownloadIcon, ExternalLinkIcon, InfoIcon, LinkIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { textFromDocument } from 'shared/documents/text-from-block';
import { isCDNUrl } from 'shared/is-cdn-url';
import { useLatestCallback, useLatestRef } from '~/hooks/use-latest-ref';
import type { PendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { AttachmentRender } from '~/modules/attachment/render/attachment-render';
import { FilePlaceholder } from '~/modules/common/file-placeholder';
import { MiddleCut } from '~/modules/common/middle-cut';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { useDownloader } from '~/modules/common/use-downloader';
import { Button } from '~/modules/ui/button';
import { Carousel, type CarouselApi, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from '~/modules/ui/carousel';
import { DialogTitle } from '~/modules/ui/dialog';
import { HelpCollapse } from '~/modules/ui/help-toggle';

export interface CarouselItemData {
  id: string;
  url: string;
  name?: string;
  filename?: string;
  /** A BlockNote block type or a MIME type; the renderer matches it by substring. */
  contentType?: string;
  convertedContentType?: string | null;
  /** `url` is a blob object URL, which fails the toolbar's CDN check. */
  isLocal?: boolean;
  /** Stored description blocks. */
  description?: string | null;
  /** The file is only on its uploader's device: the slide names the uploader, and `url` is empty. */
  pendingUpload?: PendingUpload;
  /** The file as uploaded, which Download saves; without it, Download saves `url`. */
  original?: { url: string; attachmentId?: string; context: RefContext };
  /** The attachment row's link for people who may read it; a file that is no row this device holds has none. */
  link?: string;
}

/** Keyed by the slide: the check of one slide's copy never shows on the next. */
function CopyLinkButton({ link }: { link: string }) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={t('c:copy_link')}
      className="-my-1 shrink-0"
      onClick={async ({ currentTarget }) => {
        if (!(await copyToClipboard(link, currentTarget))) toaster.error(t('c:copy_failed'));
      }}
    >
      {copied ? <CheckIcon className="text-success size-5" /> : <LinkIcon className="size-5" />}
    </Button>
  );
}

interface AttachmentViewerProps {
  items: CarouselItemData[];
  itemIndex?: number;
  /** Called with the shown slide's item; with none when the items ran out under it. */
  onSelect?: (item: CarouselItemData | undefined) => void;
}

/** The attachment dialog's slides, under a header with the title, the description toggle, Copy link, Open, Download and close. */
export function AttachmentViewer({ items, itemIndex = 0, onSelect }: AttachmentViewerProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const { download, isInProgress } = useDownloader();

  const [descriptionOpen, setDescriptionOpen] = useState(false);

  // Kept by id: the shown slide stays selected when the item set changes.
  const [selectedId, setSelectedId] = useState<string | undefined>(items[itemIndex]?.id);
  const selectedIndex = items.findIndex((item) => item.id === selectedId);
  const currentItemIndex = selectedIndex === -1 ? itemIndex : selectedIndex;
  const currentItem = items[currentItemIndex] ?? null;
  // The dialog only shows the text, and editing lives in the attachments table: without text, the toggle hides.
  const descriptionText = textFromDocument(currentItem?.description);

  // Embla restarts on `startIndex` whenever its options change: `start` moves only when the item count changes.
  const [start, setStart] = useState({ index: currentItemIndex, count: items.length });
  if (start.count !== items.length) setStart({ index: currentItemIndex, count: items.length });

  const selectSlide = (item: CarouselItemData | undefined) => {
    if (item) setSelectedId(item.id);
    onSelect?.(item);
  };

  // The carousel calls `setApi` once per Embla instance: the listener must read the latest items and handler.
  const itemsRef = useLatestRef(items);
  const handleSelect = useLatestCallback(selectSlide);
  const handleSetApi = (api: CarouselApi) => {
    api?.on('select', () => handleSelect(itemsRef.current[api.selectedScrollSnap()]));
  };

  if (!items.length || !currentItem) return null;

  return (
    <Carousel
      arrowKeysAlways
      opts={{ duration: 20, loop: true, startIndex: start.index, watchDrag: items.length > 1 }}
      className="group/carousel size-full p-2"
      setApi={handleSetApi}
    >
      {/* z-20 matches the zoom controls: at z-10 the viewer, a flex item with the same index, paints over the title.
          touch-none: a pinch on the header would zoom the page with the dialog in it.
          -my-1 on its buttons keeps the header at the stage's 3rem inset. */}
      <div className="bg-background/60 absolute top-0 left-0 z-20 w-full touch-none p-3 backdrop-blur-xs">
        <div className="flex gap-2">
          {currentItem.name ? (
            <DialogTitle className="ml-1 flex h-6 min-w-0 items-center gap-2 truncate text-base leading-6 tracking-tight max-sm:text-sm">
              {currentItem.contentType && <FilePlaceholder contentType={currentItem.contentType} className="size-4 shrink-0" strokeWidth={2} />}
              <MiddleCut text={currentItem.name} />
            </DialogTitle>
          ) : (
            <DialogTitle className="sr-only">{currentItem.filename || t('c:attachment')}</DialogTitle>
          )}
          {descriptionText && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-expanded={descriptionOpen}
              aria-label={t('c:description')}
              className="group/description-toggle -my-1 shrink-0"
              press={false}
              onClick={() => setDescriptionOpen((prev) => !prev)}
            >
              <span className="relative size-5">
                <InfoIcon className="absolute inset-0 size-5 transition duration-200 group-aria-expanded/description-toggle:rotate-90 group-aria-expanded/description-toggle:opacity-0 motion-reduce:transition-none" />
                <ChevronUpIcon className="absolute inset-0 size-5 -rotate-90 opacity-0 transition duration-200 group-aria-expanded/description-toggle:rotate-0 group-aria-expanded/description-toggle:opacity-100 motion-reduce:transition-none" />
              </span>
            </Button>
          )}
          <div className="grow" />
          {currentItem.link && <CopyLinkButton key={currentItem.id} link={currentItem.link} />}
          {isCDNUrl(currentItem.url) && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('c:open')}
              className="-my-1 shrink-0"
              onClick={() => window.open(currentItem.url, '_blank')}
            >
              <ExternalLinkIcon className="size-5" />
            </Button>
          )}

          {/* Download also takes blob URLs; Open does not: browsers differ on top-level blob navigation. */}
          {(isCDNUrl(currentItem.url) || currentItem.isLocal || (!!currentItem.original && !!currentItem.url)) && (
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={isInProgress}
              aria-label={t('c:download')}
              className="-my-1 shrink-0"
              onClick={() => {
                const { url, original, filename } = currentItem;
                void download(original ? resolveOriginalFileUrl(original, original.context) : url, filename);
              }}
            >
              {isInProgress ? <Spinner className="text-foreground-soft size-5" noDelay /> : <DownloadIcon className="size-5" />}
            </Button>
          )}

          <Button variant="ghost" size="icon-xs" aria-label={t('c:close')} className="-my-1 shrink-0" onClick={() => overlay?.close()}>
            <XIcon className="size-5" />
          </Button>
        </div>
        {descriptionText && (
          <HelpCollapse open={descriptionOpen}>
            <p className="max-w-measure mt-2 ml-1">{descriptionText}</p>
          </HelpCollapse>
        )}
      </div>

      <CarouselContent className="h-full">
        {items.map((item, index) => (
          <CarouselItem key={item.id}>
            {/* A fitted image clears the 3rem header and, from sm up, the zoom controls. */}
            <AttachmentRender item={item} active={currentItemIndex === index} className="pt-12 sm:pb-14" onBackdropClick={() => overlay?.close()} />
          </CarouselItem>
        ))}
      </CarouselContent>

      {items.length > 1 && (
        <>
          <CarouselPrevious className="shadow-floating left-4 size-11 opacity-0 transition-opacity group-hover/carousel:opacity-100 focus-visible:opacity-100 lg:left-8 [&_svg]:size-5" />
          <CarouselNext className="shadow-floating right-4 size-11 opacity-0 transition-opacity group-hover/carousel:opacity-100 focus-visible:opacity-100 lg:right-8 [&_svg]:size-5" />
        </>
      )}
    </Carousel>
  );
}
