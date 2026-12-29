// review:unreviewed

import { CheckIcon, ChevronUpIcon, CropIcon, DownloadIcon, EllipsisVerticalIcon, ExternalLinkIcon, InfoIcon, LinkIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { appConfig } from 'shared';
import { attachmentIdOf, textFromDocument } from 'shared/documents/text-from-block';
import { isCDNUrl } from 'shared/is-cdn-url';
import { hasCloudFile } from 'shared/storage-key';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useLatestCallback, useLatestRef } from '~/hooks/use-latest-ref';
import type { TKey } from '~/lib/i18n-locales';
import { AnnotateMode, type OpenedPicture, type PictureEdit } from '~/modules/attachment/annotate-mode';
import type { PendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { storedPictureEdit } from '~/modules/attachment/helpers/stored-picture-edit';
import { useCachedAttachment } from '~/modules/attachment/query';
import { AttachmentRender } from '~/modules/attachment/render/attachment-render';
import { type AnnotatorTool, lastDrawTool } from '~/modules/common/annotator/annotator';
import { editablePictureType } from '~/modules/common/annotator/picture-file';
import { DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { DropdownCopyItem } from '~/modules/common/dropdowner/dropdown-copy-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { DropdownerTriggerIcon } from '~/modules/common/dropdowner/trigger-icon';
import { FilePlaceholder } from '~/modules/common/file-placeholder';
import { ScribbleIcon } from '~/modules/common/icons/scribble-icon';
import type { IconComponent } from '~/modules/common/icons/types';
import { MiddleCut } from '~/modules/common/middle-cut';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { useDownloader } from '~/modules/common/use-downloader';
import { useCan } from '~/modules/entities/use-can';
import { Button } from '~/modules/ui/button';
import { Carousel, type CarouselApi, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from '~/modules/ui/carousel';
import { DialogTitle } from '~/modules/ui/dialog';
import { HelpCollapse } from '~/modules/ui/help-toggle';
import { dateShort } from '~/utils/format-date';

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
  /** The file is only on its uploader's device: the slide states the uploader, and `url` is empty. */
  pendingUpload?: PendingUpload;
  /** The file as uploaded, which Download saves; without it, Download saves `url`. */
  original?: { url: string; attachmentId?: string; context: RefContext };
  /** The attachment row's link for people who may read it; a file that is no row this device holds has none. */
  link?: string;
  /** A recording's levels from 0 to 1 while this device holds them, one a tenth of a second. */
  levels?: number[];
  /** The waveform file's URL a share signed for a visitor. */
  waveformUrl?: string;
  /** A link attachment's card: the slide shows it, and `url` is empty. */
  linkCard?: Attachment['linkCard'];
}

/** An action for the shown item: a header button on a wide screen, a row of the header's menu on a phone. */
export interface ViewerAction {
  label: TKey;
  icon: IconComponent;
  onSelect: () => void;
}

interface Editing extends OpenedPicture {
  itemId: string;
  tool: AnnotatorTool;
  keep: PictureEdit['keep'];
}

interface AttachmentViewerProps {
  items: CarouselItemData[];
  itemIndex?: number;
  /** Called with the shown slide's item; with none when the items ran out under it. */
  onSelect?: (item: CarouselItemData | undefined) => void;
  /** Actions for the shown item before Copy link, as an upload's queue offers Remove. */
  actions?: (item: CarouselItemData) => ViewerAction[];
  /** How an item's picture is edited where it is no stored file, as in an upload's queue; null for an item that takes no edit. */
  pictureEdit?: (item: CarouselItemData) => PictureEdit | null;
}

/**
 * The attachment dialog's slides, under a header with the title, the description toggle, the actions, Copy link, Open, Download, a
 * menu and close. The menu offers a picture's Crop & rotate and Annotate; a phone has all but close in it. An edit takes the place of
 * the header and of the slide until it is done.
 */
export function AttachmentViewer({ items, itemIndex = 0, onSelect, actions, pictureEdit }: AttachmentViewerProps) {
  const { t } = useTranslation();
  const can = useCan();
  const overlay = useOverlayClose();
  const { download, isInProgress } = useDownloader();
  const isMobile = useBreakpointBelow('sm');

  const [descriptionOpen, setDescriptionOpen] = useState(false);

  // Kept by id: the shown slide stays selected when the item set changes.
  const [selectedId, setSelectedId] = useState<string | undefined>(items[itemIndex]?.id);
  const selectedIndex = items.findIndex((item) => item.id === selectedId);
  const currentItemIndex = selectedIndex === -1 ? itemIndex : selectedIndex;
  const currentItem = items[currentItemIndex] ?? null;
  // The dialog only shows the text, and editing lives in the attachments table: without text, the toggle hides.
  const descriptionText = textFromDocument(currentItem?.description);

  // The row of a stored file this device holds: it offers the edit and tells who replaced the file.
  const storedItem = currentItem?.original ? { ...currentItem, original: currentItem.original } : null;
  const attachment = useCachedAttachment(attachmentIdOf(storedItem?.original) ?? '');
  // A link holds no file, a file in the public bucket keeps its address, and a file that waits on a device is not stored yet.
  const replaceable =
    !!attachment &&
    appConfig.has.uploads &&
    hasCloudFile(attachment.keys) &&
    !attachment.publicBucket &&
    editablePictureType.test(attachment.contentType) &&
    can('update', 'attachment', attachment);
  // An edit of a stored picture puts the edited picture in the file's place for everyone.
  const storedEdit = replaceable && attachment && storedItem ? storedPictureEdit(attachment, storedItem) : null;
  const edit = currentItem ? (pictureEdit?.(currentItem) ?? storedEdit) : null;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [opening, setOpening] = useState(false);
  const [edited, setEdited] = useState(false);
  const editingShown = editing && editing.itemId === currentItem?.id ? editing : null;
  // An edit ends with its slide: an item that left, as a file deleted elsewhere, takes its edit along.
  if (editing && !editingShown) setEditing(null);
  const replacedOn = attachment?.fileReplacedAt ? { name: attachment.fileReplacedBy?.name, date: dateShort(attachment.fileReplacedAt, 'day') } : null;
  const replacedNote = replacedOn && (replacedOn.name ? t('c:file_replaced_by_on', replacedOn) : t('c:file_replaced_on', replacedOn));

  // Embla restarts on `startIndex` whenever its options change: `start` moves only when the item count changes.
  const [start, setStart] = useState({ index: currentItemIndex, count: items.length });
  if (start.count !== items.length) setStart({ index: currentItemIndex, count: items.length });

  const selectSlide = (item: CarouselItemData | undefined) => {
    if (item) setSelectedId(item.id);
    setEdited(false);
    onSelect?.(item);
  };

  // The carousel calls `setApi` once per Embla instance: the listener must read the latest items and handler.
  const itemsRef = useLatestRef(items);
  const handleSelect = useLatestCallback(selectSlide);
  const handleSetApi = (api: CarouselApi) => {
    api?.on('select', () => handleSelect(itemsRef.current[api.selectedScrollSnap()]));
  };

  if (!items.length || !currentItem) return null;

  const itemActions = actions?.(currentItem) ?? [];
  const openUrl = currentItem.linkCard ? currentItem.linkCard.url : isCDNUrl(currentItem.url) ? currentItem.url : null;
  const openLabel = currentItem.linkCard ? t('c:open_resource', { resource: t('c:link') }) : t('c:open');
  // Download also takes blob URLs; Open does not: browsers differ on top-level blob navigation.
  const downloadable = isCDNUrl(currentItem.url) || !!currentItem.isLocal || (!!currentItem.original && !!currentItem.url);
  const menuShown = !!edit || (isMobile && (itemActions.length > 0 || !!currentItem.link || !!openUrl || downloadable));

  const openInTab = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');
  const downloadItem = () => {
    const { url, original, filename } = currentItem;
    void download(original ? resolveOriginalFileUrl(original, original.context) : url, filename);
  };

  const openEdit = (source: PictureEdit, tool: AnnotatorTool) => {
    const itemId = currentItem.id;
    setOpening(true);
    void source
      .load()
      .then(
        (opened) => setEditing({ ...opened, itemId, tool, keep: source.keep }),
        () => toaster.error(t('c:file_not_loaded')),
      )
      .finally(() => setOpening(false));
  };

  const openMenu = (trigger: HTMLButtonElement) => {
    dropdowner.getState().create(
      <>
        {edit && (
          <>
            <DropdownActionItem icon={CropIcon} onSelect={() => openEdit(edit, 'crop')}>
              {t('c:crop_and_rotate')}
            </DropdownActionItem>
            {/* Annotate opens on the drawing tool last used */}
            <DropdownActionItem icon={ScribbleIcon} onSelect={() => openEdit(edit, lastDrawTool())}>
              {t('c:annotate')}
            </DropdownActionItem>
          </>
        )}
        {isMobile && (
          <>
            {itemActions.map(({ label, icon, onSelect }) => (
              <DropdownActionItem key={label} icon={icon} onSelect={onSelect}>
                {t(label)}
              </DropdownActionItem>
            ))}
            {currentItem.link && (
              <DropdownCopyItem icon={LinkIcon} value={currentItem.link} doneText={t('c:copied')}>
                {t('c:copy_resource', { resource: t('c:link') })}
              </DropdownCopyItem>
            )}
            {openUrl && (
              <DropdownActionItem icon={ExternalLinkIcon} onSelect={() => openInTab(openUrl)}>
                {openLabel}
              </DropdownActionItem>
            )}
            {downloadable && (
              <DropdownActionItem icon={DownloadIcon} loading={isInProgress} onSelect={downloadItem}>
                {t('c:download')}
              </DropdownActionItem>
            )}
          </>
        )}
      </>,
      {
        id: 'attachment-viewer-actions',
        triggerRef: { current: trigger },
        align: 'end',
        kind: 'menu',
        lead: currentItem.name || currentItem.filename,
      },
    );
  };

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
      <div hidden={!!editingShown} className="bg-background/60 absolute top-0 left-0 z-20 w-full touch-none p-3 backdrop-blur-xs">
        <div className="flex gap-2">
          {!editingShown && <ViewerTitle item={currentItem} />}
          {(descriptionText || replacedNote) && (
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
          {!editingShown && !isMobile && (
            <>
              {itemActions.map(({ label, icon: Icon, onSelect }) => (
                <Button key={label} variant="ghost" size="icon-xs" aria-label={t(label)} className="-my-1 shrink-0" onClick={onSelect}>
                  <Icon className="size-5" />
                </Button>
              ))}
              {currentItem.link && <CopyLinkButton key={currentItem.id} link={currentItem.link} />}
              {openUrl && (
                <Button variant="ghost" size="icon-xs" aria-label={openLabel} className="-my-1 shrink-0" onClick={() => openInTab(openUrl)}>
                  <ExternalLinkIcon className="size-5" />
                </Button>
              )}
              {downloadable && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={isInProgress}
                  aria-label={t('c:download')}
                  className="-my-1 shrink-0"
                  onClick={downloadItem}
                >
                  {isInProgress ? <Spinner className="text-foreground-soft size-5" noDelay /> : <DownloadIcon className="size-5" />}
                </Button>
              )}
            </>
          )}
          {/* Keyed per slide: an edit ends where it began, on the menu that opened it */}
          {!editingShown && menuShown && (
            <Button
              key={`menu-${currentItem.id}`}
              variant="ghost"
              size="icon-xs"
              autoFocus={edited}
              aria-label={t('c:resource_actions', { resource: t('c:file') })}
              className="-my-1 shrink-0"
              onClick={({ currentTarget }) => openMenu(currentTarget)}
            >
              {opening ? (
                <Spinner className="text-foreground-soft size-5" noDelay />
              ) : (
                <DropdownerTriggerIcon icon={EllipsisVerticalIcon} className="size-5" />
              )}
            </Button>
          )}

          <Button variant="ghost" size="icon-xs" aria-label={t('c:close')} className="-my-1 shrink-0" onClick={() => overlay?.close()}>
            <XIcon className="size-5" />
          </Button>
        </div>
        {(descriptionText || replacedNote) && (
          <HelpCollapse open={descriptionOpen}>
            {descriptionText && <p className="max-w-measure mt-2 ml-1">{descriptionText}</p>}
            {replacedNote && <p className="text-foreground-soft mt-2 ml-1 text-sm">{replacedNote}</p>}
          </HelpCollapse>
        )}
      </div>

      <CarouselContent className="h-full">
        {items.map((item, index) => (
          <CarouselItem key={item.id}>
            {/* A fitted image clears the 3rem header and, from sm up, the zoom controls. */}
            {editingShown?.itemId === item.id ? (
              <AnnotateMode
                title={<ViewerTitle item={item} />}
                picture={editingShown.picture}
                layer={editingShown.layer}
                tool={editingShown.tool}
                keep={editingShown.keep}
                onLeave={() => {
                  setEditing(null);
                  setEdited(true);
                }}
              />
            ) : (
              <AttachmentRender item={item} active={currentItemIndex === index} className="pt-12 sm:pb-14" onBackdropClick={() => overlay?.close()} />
            )}
          </CarouselItem>
        ))}
      </CarouselContent>

      {items.length > 1 && !editingShown && (
        <>
          <CarouselPrevious className="shadow-floating left-4 size-11 opacity-0 transition-opacity group-hover/carousel:opacity-100 focus-visible:opacity-100 lg:left-8 [&_svg]:size-5" />
          <CarouselNext className="shadow-floating right-4 size-11 opacity-0 transition-opacity group-hover/carousel:opacity-100 focus-visible:opacity-100 lg:right-8 [&_svg]:size-5" />
        </>
      )}
    </Carousel>
  );
}

/** The item's icon and name, the dialog's title: an edit keeps it above the picture. */
function ViewerTitle({ item }: { item: CarouselItemData }) {
  const { t } = useTranslation();

  if (!item.name) return <DialogTitle className="sr-only">{item.filename || t('c:attachment')}</DialogTitle>;
  return (
    <DialogTitle className="ml-1 flex h-6 min-w-0 items-center gap-2 truncate text-base leading-6 tracking-tight max-sm:text-sm">
      {item.linkCard ? (
        <LinkIcon className="size-4 shrink-0" />
      ) : (
        item.contentType && <FilePlaceholder contentType={item.contentType} className="size-4 shrink-0" strokeWidth={2} />
      )}
      <MiddleCut text={item.name} />
    </DialogTitle>
  );
}

/** Keyed by the slide: the check of one slide's copy never shows on the next. */
function CopyLinkButton({ link }: { link: string }) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={t('c:copy_resource', { resource: t('c:link') })}
      className="-my-1 shrink-0"
      onClick={async ({ currentTarget }) => {
        if (!(await copyToClipboard(link, currentTarget))) toaster.error(t('c:copy_failed'));
      }}
    >
      {copied ? <CheckIcon className="text-success size-5" /> : <LinkIcon className="size-5" />}
    </Button>
  );
}
