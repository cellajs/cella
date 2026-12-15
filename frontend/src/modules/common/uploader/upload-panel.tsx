// review:unreviewed

import type { Uppy } from '@uppy/core';
import { UppyContextProvider, useDropzone, useUppyEvent, useUppyState } from '@uppy/react';
import type { TFunction } from 'i18next';
import { FolderOpenIcon, PlusIcon, UploadIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useEventListener } from '~/hooks/use-event-listener';
import type { TKey } from '~/lib/i18n-locales';
import { toaster } from '~/modules/common/toaster/toaster';
import { AudioPanel } from '~/modules/common/uploader/audio-panel';
import { CameraPanel, ScreenPanel } from '~/modules/common/uploader/capture-panel';
import { CropPanel } from '~/modules/common/uploader/crop-panel';
import { LinkPanel } from '~/modules/common/uploader/link-panel';
import type { CustomUppy, CustomUppyFile, CustomUppyOptions, Plugins } from '~/modules/common/uploader/types';
import { UploadFileRows } from '~/modules/common/uploader/upload-file-rows';
import { type Source, SourceButtons, usableSources } from '~/modules/common/uploader/upload-sources';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { formatList } from '~/utils/format-list';

const kindTypes: [TKey, string[]][] = [
  ['c:image_other', ['image/*', '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg']],
  ['c:video_other', ['video/*', '.mp4', '.mov', '.avi', '.mkv', '.webm']],
  ['c:audio', ['audio/*', '.mp3', '.wav', '.ogg', '.m4a']],
];
const everyKind: TKey[] = [...kindTypes.map(([kind]) => kind), 'c:file_other'];

const kindOf = (type: string) => kindTypes.find(([, types]) => types.includes(type))?.[0] ?? 'c:file_other';

const restrictionNote = (t: TFunction, { allowedFileTypes, maxNumberOfFiles, maxFileSize }: Partial<CustomUppyOptions['restrictions']>) => {
  const kinds = allowedFileTypes?.includes('*/*') ? everyKind : [...new Set((allowedFileTypes ?? []).map(kindOf))];

  const labels: string[] = [];
  // Allowing every kind is no restriction
  if (kinds.length && kinds.length < everyKind.length) {
    const names = kinds.map((kind) => t('c:upload_note.kind', { kind: t(kind) }));
    labels.push(t('c:upload_note.only', { kinds: formatList(names) }));
  }
  if (maxNumberOfFiles != null) labels.push(t('c:upload_note.max_files', { count: maxNumberOfFiles }));
  if (maxFileSize != null) labels.push(t('c:upload_note.max_size', { size: formatBytes(maxFileSize) }));

  return labels.join(' · ');
};

/** Uppy reports a refused or failed upload through its events: the rejection carries nothing more to show. */
const runUpload = (upload: Promise<unknown>) => void upload.catch(() => {});

type View = { type: 'files' } | { type: Source } | { type: 'crop'; file: CustomUppyFile };

interface UploadPanelProps {
  uppy: CustomUppy;
  /** The plugins the caller registered on `uppy` with `registerUppyPlugins`. */
  plugins: Plugins;
  /** Opens the crop for each added image and uploads it once saved, as an avatar or banner does. */
  cropOnPick?: boolean;
}

/** Collects files from the device and the registered sources, then uploads them. */
export function UploadPanel({ uppy, plugins, cropOnPick = false }: UploadPanelProps) {
  const [view, setView] = useState<View>({ type: 'files' });
  const showFiles = () => setView({ type: 'files' });

  // Uppy reports refused files and failed sources as info messages
  useUppyEvent(uppy, 'info-visible', () => {
    const info = uppy.getState().info.at(-1);
    if (info?.type !== 'error' && info?.type !== 'warning') return;
    toaster[info.type](info.message, { description: typeof info.details === 'string' && info.details ? info.details : undefined });
  });

  // A source's view closes once its file is in, and an avatar's picture goes to its crop
  useUppyEvent(uppy, 'file-added', (file) => {
    if (!cropOnPick) return showFiles();
    if (uppy.getPlugin('ImageEditor')?.canEditFile(file)) return setView({ type: 'crop', file });
    showFiles();
    runUpload(uppy.upload());
  });

  useUppyEvent(uppy, 'file-editor:complete', () => {
    showFiles();
    if (cropOnPick) runUpload(uppy.upload());
  });

  const cancelCrop = (file: CustomUppyFile) => {
    if (cropOnPick) uppy.removeFile(file.id);
    showFiles();
  };

  return (
    // Library type gap: the provider takes Uppy with its default meta and body types only, and the hooks read neither
    <UppyContextProvider uppy={uppy as unknown as Uppy}>
      {view.type === 'files' && (
        <FilesView
          uppy={uppy}
          sources={usableSources(plugins)}
          onPick={(source) => setView({ type: source })}
          onCrop={plugins.includes('image-editor') && !cropOnPick ? (file) => setView({ type: 'crop', file }) : undefined}
        />
      )}
      {view.type === 'webcam' && <CameraPanel uppy={uppy} onBack={showFiles} />}
      {view.type === 'screen-capture' && <ScreenPanel onBack={showFiles} />}
      {view.type === 'audio' && <AudioPanel uppy={uppy} onBack={showFiles} />}
      {view.type === 'url' && <LinkPanel uppy={uppy} onBack={showFiles} />}
      {view.type === 'crop' && <CropPanel file={view.file} uploadsOnSave={cropOnPick} onCancel={() => cancelCrop(view.file)} />}
    </UppyContextProvider>
  );
}

interface FilesViewProps {
  uppy: CustomUppy;
  sources: Source[];
  onPick: (source: Source) => void;
  onCrop?: (file: CustomUppyFile) => void;
}

function FilesView({ uppy, sources, onPick, onCrop }: FilesViewProps) {
  const { t } = useTranslation();
  const isPhone = useBreakpointBelow('sm');
  const inputRef = useRef<HTMLInputElement>(null);
  // Entering a child fires before leaving its parent: the depth reaches zero only when the drag leaves the panel
  const [dragDepth, setDragDepth] = useState(0);
  const files = Object.values(useUppyState(uppy, (state) => state.files));

  const { getRootProps, getInputProps } = useDropzone({
    noClick: true,
    onDragEnter: () => setDragDepth((depth) => depth + 1),
    onDragLeave: () => setDragDepth((depth) => Math.max(0, depth - 1)),
    onDrop: () => setDragDepth(0),
  });

  // The dialog holds the focus, so a paste anywhere in it bubbles to the window
  useEventListener('paste', (event) => {
    const pasted = [...(event.clipboardData?.files ?? [])];
    if (!pasted.length) return;
    event.preventDefault();
    uppy.addFiles(pasted.map((file) => ({ source: 'paste', name: file.name, type: file.type, data: file })));
  });

  const browse = () => inputRef.current?.click();
  const note = restrictionNote(t, uppy.opts.restrictions);
  const isDragging = dragDepth > 0;

  return (
    <div {...getRootProps()} className="grid min-w-0 gap-4">
      <input ref={inputRef} {...getInputProps()} hidden />
      {note && <p className="text-muted-foreground text-sm">{note}</p>}

      {files.length > 0 ? (
        <FileQueue uppy={uppy} files={files} sources={sources} onPick={onPick} onCrop={onCrop} onBrowse={browse} isDragging={isDragging} />
      ) : isPhone ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] gap-2">
          <Button variant="outline" size="auto" className="flex-col gap-1.5 px-2 py-3" onClick={browse}>
            <FolderOpenIcon className="size-5" />
            {t('c:file_other')}
          </Button>
          <SourceButtons sources={sources} onPick={onPick} look="tile" />
        </div>
      ) : (
        <>
          <div
            className={cn(
              'border-input flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-10 text-center transition-colors',
              isDragging && 'border-primary bg-primary/5',
            )}
          >
            <UploadIcon className="text-muted-foreground size-6" />
            <p className="text-foreground-soft text-sm">{t('c:drop_or_paste_files')}</p>
            <Button variant="outline" size="sm" onClick={browse}>
              {t('c:browse_files')}
            </Button>
          </div>
          {sources.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground mr-1 text-sm">{t('c:add_from')}</span>
              <SourceButtons sources={sources} onPick={onPick} look="button" />
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface FileQueueProps extends FilesViewProps {
  files: CustomUppyFile[];
  onBrowse: () => void;
  isDragging: boolean;
}

/** The added files, a bar to add more, and the upload, retry or cancel button. */
function FileQueue({ uppy, files, sources, onPick, onCrop, onBrowse, isDragging }: FileQueueProps) {
  const { t } = useTranslation();
  const isPhone = useBreakpointBelow('sm');
  const isUploading = useUppyState(uppy, (state) => Object.keys(state.currentUploads).length > 0);
  const totalProgress = useUppyState(uppy, (state) => state.totalProgress);
  const hasError = useUppyState(uppy, (state) => state.error !== null);
  const count = files.length;

  return (
    <>
      <UploadFileRows uppy={uppy} files={files} isUploading={isUploading} onCrop={onCrop} />
      {!isUploading && (
        <div
          className={cn(
            'border-input flex items-center gap-1 rounded-md border border-dashed p-1 transition-colors',
            isDragging && 'border-primary bg-primary/5',
          )}
        >
          <Button variant="ghost" size="sm" onClick={onBrowse}>
            <PlusIcon className="size-4" />
            {t('c:add_files')}
          </Button>
          <div className="ml-auto flex">
            <SourceButtons sources={sources} onPick={onPick} look="icon" />
          </div>
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="text-muted-foreground text-sm sm:mr-auto" aria-live="polite">
          {isUploading
            ? t('c:uploading_files', { count, percent: totalProgress })
            : t('c:files_summary', { count, size: formatBytes(files.reduce((total, file) => total + (file.size ?? 0), 0)) })}
        </p>
        {isUploading ? (
          <Button variant="outline" onClick={() => uppy.cancelAll()}>
            {t('c:cancel_upload')}
          </Button>
        ) : hasError ? (
          <Button size={isPhone ? 'block' : 'default'} onClick={() => runUpload(uppy.retryAll())}>
            {t('c:retry_upload')}
          </Button>
        ) : (
          <Button size={isPhone ? 'block' : 'default'} onClick={() => runUpload(uppy.upload())}>
            {t('c:upload_files', { count })}
          </Button>
        )}
      </div>
    </>
  );
}
