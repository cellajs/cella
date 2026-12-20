// review:unreviewed

import type { Uppy } from '@uppy/core';
import { UppyContextProvider, useDropzone, useUppyEvent, useUppyState } from '@uppy/react';
import { FilePlusIcon, FolderOpenIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useEventListener } from '~/hooks/use-event-listener';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { toaster } from '~/modules/common/toaster/toaster';
import { AudioPanel } from '~/modules/common/uploader/audio-panel';
import { CameraPanel, ScreenPanel } from '~/modules/common/uploader/capture-panel';
import { CropPanel } from '~/modules/common/uploader/crop-panel';
import { LinkPanel } from '~/modules/common/uploader/link-panel';
import { openQueuedFiles } from '~/modules/common/uploader/open-queued-files';
import { SourceStage } from '~/modules/common/uploader/source-stage';
import type { CustomUppy, CustomUppyFile, Plugins } from '~/modules/common/uploader/types';
import { UploadFileRows } from '~/modules/common/uploader/upload-file-rows';
import { type Source, SourcePicker, type SourceView, useUsableSources } from '~/modules/common/uploader/upload-sources';
import { useQueueLanding } from '~/modules/common/uploader/use-queue-landing';
import type { UppyEvents } from '~/modules/common/uploader/use-uppy-upload';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

/** Uppy reports a refused or failed upload through its events: the rejection carries nothing more to show. */
const runUpload = (upload: Promise<unknown>) => void upload.catch(() => {});

interface UploadPanelProps {
  uppy: CustomUppy;
  /** The plugins the caller registered on `uppy` with `registerUppyPlugins`. */
  plugins: Plugins;
  /** Width over height each added picture is cropped to before it uploads at once, as an avatar or banner is. */
  cropAspectRatio?: number;
  onLink?: UppyEvents['onLink'];
}

/** The types a canvas reads: an avatar's crop also takes a GIF, which it stops moving. */
const croppableType = /^image\/(jpe?g|png|bmp|webp|gif)$/;

/** Collects files from the device and the registered sources into one queue, then uploads it. */
export function UploadPanel({ uppy, plugins, cropAspectRatio, onLink }: UploadPanelProps) {
  const [view, setView] = useState<SourceView>('files');
  const [cropping, setCropping] = useState<{ fileId: string; picture: Blob } | null>(null);
  const files = Object.values(useUppyState(uppy, (state) => state.files));
  const sources = useUsableSources(plugins);

  // A queued picture is drawn on and cropped in the viewer
  const openViewer = (fileId: string) => openQueuedFiles({ uppy, fileId, editable: plugins.includes('image-editor') && !cropAspectRatio });

  // Uppy reports refused files and failed sources as info messages
  useUppyEvent(uppy, 'info-visible', () => {
    const info = uppy.getState().info.at(-1);
    if (info?.type !== 'error' && info?.type !== 'warning') return;
    toaster[info.type](info.message, { description: typeof info.details === 'string' && info.details ? info.details : undefined });
  });

  // An avatar's picture goes to its crop, and uploads at once when it cannot be cropped
  useUppyEvent(uppy, 'file-added', (file) => {
    if (!cropAspectRatio) return;
    if (file.data instanceof Blob && croppableType.test(file.type)) return setCropping({ fileId: file.id, picture: file.data });
    runUpload(uppy.upload());
  });

  return (
    // Library type gap: the provider takes Uppy with its default meta and body types only, and the hooks read neither
    <UppyContextProvider uppy={uppy as unknown as Uppy}>
      {cropping && cropAspectRatio && (
        <CropPanel
          uppy={uppy}
          {...cropping}
          aspectRatio={cropAspectRatio}
          onCancel={() => {
            uppy.removeFile(cropping.fileId);
            setCropping(null);
          }}
          onSaved={() => {
            setCropping(null);
            runUpload(uppy.upload());
          }}
        />
      )}
      {/* Hidden, never unmounted: a crop leaves a stream, a recording and a typed link running */}
      <SourcesView
        uppy={uppy}
        files={files}
        hidden={!!cropping}
        sources={sources}
        view={view}
        onView={setView}
        onOpen={(file) => openViewer(file.id)}
        onLink={onLink}
      />
    </UppyContextProvider>
  );
}

/** The panel while Uppy starts, at the height of its first view: the sources and the files wait. */
export function PendingUploadPanel({ plugins }: { plugins: Plugins }) {
  const sources = useUsableSources(plugins);

  return (
    <div className="flex flex-auto flex-col gap-4 contain-inline-size">
      {sources.length > 0 && <SourcePicker sources={sources} value="files" />}
      <div className="grid flex-1 grid-cols-1">
        <DeviceFiles hasFiles={false} />
      </div>
    </div>
  );
}

interface SourcesViewProps {
  uppy: CustomUppy;
  files: CustomUppyFile[];
  hidden: boolean;
  sources: Source[];
  view: SourceView;
  onView: (view: SourceView) => void;
  onOpen: (file: CustomUppyFile) => void;
  onLink: UppyEvents['onLink'];
}

interface Drag {
  /** Entering a child fires before leaving its parent: the depth reaches zero only when the drag leaves the panel. */
  depth: number;
  /** The files the drag carries: null where the browser tells only that it carries some. */
  carried: number | null;
  /** A recording or a capture runs: the frame leaves it in sight and covers only the queue. */
  keepsSource: boolean;
}

const noDrag: Drag = { depth: 0, carried: 0, keepsSource: false };

/** The files a drag carries, which a browser counts before the drop. */
const carriedFiles = (event: Event) => {
  const transfer = 'dataTransfer' in event && event.dataTransfer instanceof DataTransfer ? event.dataTransfer : null;
  if (!transfer?.types.includes('Files')) return 0;
  return [...transfer.items].filter((item) => item.kind === 'file').length || null;
};

/** The picked source above the queue: a file dropped or pasted anywhere in it joins the queue. */
function SourcesView({ uppy, files, hidden, sources, view, onView, onOpen, onLink }: SourcesViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const flightsRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(noDrag);
  const isUploading = useUppyState(uppy, (state) => Object.keys(state.currentUploads).length > 0);
  const hasFiles = files.length > 0;
  useQueueLanding(uppy, slotRef, flightsRef);

  const { getRootProps, getInputProps } = useDropzone({
    noClick: true,
    onDragEnter: (event) => {
      const carried = carriedFiles(event);
      const keepsSource = hasFiles && !!slotRef.current?.querySelector('[data-live-source]');
      setDrag((now) => (now.depth ? { ...now, depth: now.depth + 1 } : { depth: 1, carried, keepsSource }));
    },
    onDragLeave: () => setDrag((now) => (now.depth > 1 ? { ...now, depth: now.depth - 1 } : noDrag)),
  });

  // The dialog holds the focus, so a paste anywhere in it bubbles to the window
  useEventListener('paste', (event) => {
    const pasted = [...(event.clipboardData?.files ?? [])];
    if (!pasted.length) return;
    event.preventDefault();
    uppy.addFiles(pasted.map((file) => ({ source: 'paste', name: file.name, type: file.type, data: file })));
  });

  const browse = () => inputRef.current?.click();
  const frame = drag.depth > 0 && drag.carried !== 0 && <DropFrame carried={drag.carried} />;

  return (
    // The width comes from the dialog alone: the picker's labels, which never wrap, would widen a phone's dialog
    <div
      {...getRootProps()}
      // Uppy reports only a drop of files: any drop ends the drag
      onDropCapture={() => setDrag(noDrag)}
      hidden={hidden}
      className="flex flex-auto flex-col gap-4 contain-inline-size"
    >
      <input ref={inputRef} {...getInputProps()} hidden />
      {sources.length > 0 && <SourcePicker sources={sources} value={view} onValueChange={onView} />}

      {/* What a drop joins: the source and the queue, under one frame */}
      <div className={cn('relative flex flex-col gap-4', !hasFiles && 'flex-1')}>
        {/* Until the first file the view takes the height the upload dialog keeps */}
        <div ref={slotRef} className={cn('grid grid-cols-1', !hasFiles && 'flex-1')}>
          {view === 'files' && <DeviceFiles hasFiles={hasFiles} onBrowse={browse} />}
          {view === 'webcam' && <CameraPanel uppy={uppy} hasFiles={hasFiles} />}
          {view === 'screen-capture' && <ScreenPanel uppy={uppy} hasFiles={hasFiles} />}
          {view === 'audio' && <AudioPanel uppy={uppy} hasFiles={hasFiles} />}
          {view === 'url' && <LinkPanel uppy={uppy} hasFiles={hasFiles} onLink={onLink} />}
        </div>
        {/* Mounted while empty: the first file opens its row as every later one does */}
        <div className={cn('relative', !hasFiles && 'hidden')}>
          <UploadFileRows uppy={uppy} files={files} isUploading={isUploading} onOpen={onOpen} />
          {drag.keepsSource && frame}
        </div>
        {!drag.keepsSource && frame}
        <div ref={flightsRef} aria-hidden className="pointer-events-none absolute inset-0 z-20" />
      </div>

      {hasFiles && <QueueActions uppy={uppy} count={files.length} isUploading={isUploading} />}
    </div>
  );
}

/** The frame over what a drop joins, with the count the drag carries. */
function DropFrame({ carried }: { carried: number | null }) {
  const { t } = useTranslation();

  return (
    <div className="border-primary bg-background/90 pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-md border-2 border-dashed p-3 text-center">
      <FilePlusIcon className="size-4 shrink-0" />
      <p className="text-foreground text-sm font-medium">{carried ? t('c:drop_to_add_files', { count: carried }) : t('c:drop_or_paste_files')}</p>
    </div>
  );
}

interface DeviceFilesProps {
  hasFiles: boolean;
  /** Absent while Uppy starts: the button then waits with a spinner. */
  onBrowse?: () => void;
}

/** The device's files: a drop zone from `sm` up, which a queue makes the band every source shares. */
function DeviceFiles({ hasFiles, onBrowse }: DeviceFilesProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const isTall = !hasFiles && !isMobile;
  const browseButton = (variant: 'default' | 'outline') => (
    <Button variant={variant} loading={!onBrowse} onClick={onBrowse}>
      {t('c:browse_files')}
    </Button>
  );

  // A phone drops nothing: until the first file it says what Browse opens
  if (isMobile && !hasFiles) {
    return (
      <SourceStage icon={FolderOpenIcon} controls={browseButton('default')}>
        <p className="text-muted-foreground text-sm">{t('c:files_on_this_device')}</p>
      </SourceStage>
    );
  }

  return (
    <div
      className={cn(
        'bg-muted flex items-center gap-3 rounded-md p-3 transition-colors',
        // The dash takes its width out of the padding: the band stays as tall as the other sources'
        'sm:border-muted-foreground/40 sm:border-2 sm:border-dashed sm:p-[calc(--spacing(3)-2px)]',
        isTall && 'flex-col justify-center text-center',
      )}
    >
      <p className={cn('text-foreground-soft text-sm', !isTall && 'min-w-0 flex-1 truncate')}>
        {t(isMobile ? 'c:this_device' : 'c:drop_or_paste_files')}
      </p>
      {browseButton('outline')}
    </div>
  );
}

interface QueueActionsProps {
  uppy: CustomUppy;
  count: number;
  isUploading: boolean;
}

/** The queue's upload, retry or cancel, and the discard that empties it. */
function QueueActions({ uppy, count, isUploading }: QueueActionsProps) {
  const { t } = useTranslation();
  const totalProgress = useUppyState(uppy, (state) => state.totalProgress);
  const hasError = useUppyState(uppy, (state) => state.error !== null);

  return (
    <FormActions className="pinned-actions items-center">
      {isUploading ? (
        <Button variant="outline" onClick={() => uppy.cancelAll()}>
          {t('c:cancel_upload')}
        </Button>
      ) : (
        <>
          <Button onClick={() => runUpload(hasError ? uppy.retryAll() : uppy.upload())}>
            {hasError ? t('c:retry_upload') : t('c:upload_files', { count })}
          </Button>
          <Button variant="secondary" onClick={() => uppy.cancelAll()}>
            {t('c:discard')}
          </Button>
        </>
      )}
      <p className="text-muted-foreground text-sm max-sm:w-full sm:ml-auto" aria-live="polite">
        {isUploading && t('c:uploading_files', { count, percent: totalProgress })}
      </p>
    </FormActions>
  );
}
