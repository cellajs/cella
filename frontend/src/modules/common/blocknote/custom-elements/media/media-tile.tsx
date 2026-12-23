// review:unreviewed

import { useExtensionState } from '@blocknote/react';
import { CloudOffIcon, PlayIcon } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import { splitFileName } from 'shared/file-kind';
import { formatBytes } from 'shared/utils/format-bytes';
import { getBlockPendingUpload, type PendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolvePreviewImageUrl } from '~/modules/attachment/helpers/resolve-url';
import { useCachedAttachmentKey } from '~/modules/attachment/query';
import { editorPropsExtension } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { fileGroupExtension, type MemberLayout } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { fitTileToPicture, naturalShapeLimit } from '~/modules/common/blocknote/custom-elements/media/fit-picture';
import { MediaActions } from '~/modules/common/blocknote/custom-elements/media/media-actions';
import { type EditedField, MediaField, ResizeHandles } from '~/modules/common/blocknote/custom-elements/media/media-fields';
import { isLoadableUrl, kindOf, type MediaBlockShape, type MediaRenderProps } from '~/modules/common/blocknote/custom-elements/media/media-props';
import { pendingText } from '~/modules/common/blocknote/custom-elements/media/upload-liveness';
import { type MediaFile, useMediaFile } from '~/modules/common/blocknote/custom-elements/media/use-media-file';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { fileKindView } from '~/modules/common/file-placeholder';
import { Spinner } from '~/modules/common/spinner';

const extensionLabelOf = (name: string) => {
  const { extension } = splitFileName(name);
  return extension.length <= 4 ? extension.toUpperCase() : undefined;
};

// `image` also shows a video's poster or a document's first page; `video` shows the first frame.
type TileView =
  | { type: 'image'; src?: string }
  | { type: 'video'; src: string }
  | { type: 'playing'; src: string; onEnded: () => void }
  | { type: 'icon'; state?: ReactNode; note?: string }
  | { type: 'empty' };

const shows = (view: TileView) => view.type === 'image' || view.type === 'video' || view.type === 'playing';

/** With no stored size, a video or a file not yet showing reserves 16:9; a picture keeps its natural size. */
const naturalShapeStyle = (block: MediaBlockShape, view: TileView, resizedWidth?: number): CSSProperties | undefined => {
  const { width, height } = block.props;
  const known = width > 0 && height > 0;
  const ratio = known ? width / height : block.type === 'video' || view.type !== 'image' ? 16 / 9 : undefined;
  if (resizedWidth) return { width: `${resizedWidth}px`, aspectRatio: ratio };
  if (!ratio) return undefined;
  const fitted = Math.min(known ? width : naturalShapeLimit.width, naturalShapeLimit.width, naturalShapeLimit.height * ratio);
  return { width: `${Math.round(fitted)}px`, aspectRatio: ratio };
};

interface FileTileProps {
  block: MediaBlockShape;
  view: TileView;
  /** A lone picture or video, in its natural shape; any other tile takes its row's height. */
  naturalShape?: boolean;
  /** In pixels: a lone picture's or video's stored or dragged width. */
  resizedWidth?: number;
  /** Opens the file from the focused tile; only a mounted editor's tile takes focus. */
  onOpen?: () => void;
  /** A lone video's own play button, which plays it in place. */
  play?: ReactNode;
  /** True while the caption field is open: a lone picture hides its caption line. */
  editingCaption?: boolean;
  children?: ReactNode;
}

function FileTile({ block, view, naturalShape = false, resizedWidth, onOpen, play, editingCaption = false, children }: FileTileProps) {
  const { name, caption, size } = block.props;
  const kind = kindOf(block);
  const Icon = fileKindView(kind).icon;
  const style = naturalShape ? naturalShapeStyle(block, view, resizedWidth) : undefined;
  const natural = naturalShape && !style?.aspectRatio;
  // A lone picture puts its caption below it; the bar shows the caption, or the name while no picture shows.
  const captionBelow = naturalShape && block.type === 'image';
  const label = (!captionBelow && caption) || (block.type === 'image' && shows(view) ? '' : splitFileName(name).base || name);
  const extensionLabel = block.type === 'image' ? undefined : extensionLabelOf(name);
  const openOnKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    onOpen?.();
  };
  const tile = (
    <div
      className="bn-file-tile"
      style={style}
      data-type={block.type}
      data-view={view.type}
      data-scrim={(block.type === 'video' && shows(view)) || undefined}
      data-natural-shape={naturalShape ? '' : undefined}
      data-resized={naturalShape && resizedWidth ? '' : undefined}
      data-natural={natural ? (resizedWidth ? 'resized' : '') : undefined}
    >
      <div className="bn-file-tile-face" title={name} {...(onOpen && { role: 'button', tabIndex: 0, 'aria-label': name, onKeyDown: openOnKey })}>
        {view.type === 'image' && (
          <img
            className="bn-file-tile-image"
            src={view.src}
            alt={block.type === 'image' && view.src ? name : ''}
            draggable={false}
            onLoad={({ currentTarget }) => fitTileToPicture(currentTarget)}
          />
        )}
        {view.type === 'video' && <video className="bn-file-tile-image" src={view.src} preload="metadata" muted playsInline draggable={false} />}
        {view.type === 'icon' && (
          <span className="bn-file-tile-icon">
            {view.state ?? <Icon className="size-8" strokeWidth={1.5} aria-hidden />}
            {view.note !== undefined && <span className="bn-file-tile-note">{view.note}</span>}
          </span>
        )}
        {block.type === 'video' && !play && (view.type === 'image' || view.type === 'video') && (
          <span className="bn-file-tile-play">
            <PlayIcon className="size-4.5" fill="currentColor" aria-hidden />
          </span>
        )}
        {label && (
          <span className="bn-file-tile-label">
            {extensionLabel && (
              <span className="bn-file-tile-extension" data-kind={kind}>
                {extensionLabel}
                {size > 0 && <span className="bn-file-tile-size"> · {formatBytes(size)}</span>}
              </span>
            )}
            <span className="bn-file-tile-name">{label}</span>
          </span>
        )}
      </div>
      {/* Outside the face: the video's controls take their own keys and clicks */}
      {view.type === 'playing' && (
        <video
          ref={holdPlayingVideo}
          className="bn-file-tile-image"
          src={view.src}
          controls
          autoPlay
          playsInline
          draggable={false}
          onEnded={view.onEnded}
          onClick={(event) => event.stopPropagation()}
        />
      )}
      {play}
      {children}
    </div>
  );
  if (!captionBelow) return tile;
  return (
    <div className="bn-file-natural-shape">
      {tile}
      {caption && !editingCaption && <p className="bn-file-caption">{caption}</p>}
    </div>
  );
}

// Focused for the keyboard that pressed play. Mousedown stops here: the editor would move focus off the video.
const holdPlayingVideo = (video: HTMLVideoElement | null) => {
  if (!video) return;
  video.focus();
  const keep = (event: MouseEvent) => event.stopPropagation();
  video.addEventListener('mousedown', keep);
  return () => video.removeEventListener('mousedown', keep);
};

interface PlayButtonProps {
  onClick?: () => void;
  /** In the static render, `usePlayingInPlace` plays this video file in place. */
  src?: string;
  /** In the static render, `usePlayingInPlace` loads this link card's player in place. */
  player?: { url: string; title: string };
}

export function PlayButton({ onClick, src, player }: PlayButtonProps) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="bn-file-tile-play"
      aria-label={t('c:play')}
      data-play-src={src}
      data-play-player={player?.url}
      data-play-title={player?.title}
      onClick={onClick}
    >
      <PlayIcon className="size-4.5" fill="currentColor" aria-hidden />
    </button>
  );
}

const tileView = (block: MediaBlockShape, src: string | undefined, preview: string | undefined): TileView => {
  if (block.type === 'image') return { type: 'image', src };
  if (preview) return { type: 'image', src: preview };
  if (block.type === 'video') return src ? { type: 'video', src } : { type: 'empty' };
  return { type: 'icon' };
};

// A lone tile has room to say whose device holds the file; a grouped tile tells only a screen reader.
const pendingView = (pending: PendingUpload, lone: boolean): TileView => {
  const message = pendingText(pending);
  return { type: 'icon', state: <CloudOffIcon className="size-6" strokeWidth={1.5} aria-label={message} />, note: lone ? message : undefined };
};

interface StaticTileProps {
  block: MediaBlockShape;
  layout: MemberLayout;
  preview?: string;
  hidden: boolean;
}

export function StaticTile({ block, layout, preview, hidden }: StaticTileProps) {
  const pending = getBlockPendingUpload(block.props);
  const naturalShape = layout === 'naturalShape';
  // The first pass holds only references, which load nothing: an image or a video shows in the second.
  const src = !hidden && isLoadableUrl(block.props.url) ? block.props.url : undefined;
  const view: TileView = hidden ? { type: 'icon' } : pending ? pendingView(pending, layout !== 'tile') : tileView(block, src, preview);
  const play = naturalShape && block.type === 'video' && src ? <PlayButton src={src} /> : undefined;
  return <FileTile block={block} view={view} naturalShape={naturalShape} resizedWidth={block.props.previewWidth} play={play} />;
}

// Resolves again when the row's preview key arrives, e.g. after a file uploaded elsewhere.
function usePreviewImage(attachmentId: string | undefined, media: RefContext) {
  const previewKey = useCachedAttachmentKey(attachmentId, 'preview');
  const [preview, setPreview] = useState<{ attachmentId: string; key: string | null; src: string | null }>();
  const { tenantId, organizationId } = media;
  useEffect(() => {
    if (!attachmentId) return;
    let active = true;
    resolvePreviewImageUrl(attachmentId, { tenantId, organizationId }).then(
      (src) => {
        if (active) setPreview({ attachmentId, key: previewKey, src });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [attachmentId, previewKey, tenantId, organizationId]);
  return preview && preview.attachmentId === attachmentId && preview.key === previewKey ? (preview.src ?? undefined) : undefined;
}

interface LiveTileState {
  file: MediaFile;
  /** Set while the file uploads, here or on the device its `note` names. */
  upload: { note?: string } | null;
  preview: string | undefined;
  lone: boolean;
}

const liveTileView = (block: MediaBlockShape, { file, upload, preview, lone }: LiveTileState): TileView => {
  if (upload) return { type: 'icon', state: <Spinner size="sm" noDelay />, note: lone ? upload.note : undefined };
  if (file.status === 'pending') return pendingView(file.pending, lone);
  if (file.status === 'gone') return { type: 'icon' };
  return tileView(block, file.status === 'ready' ? file.src : undefined, preview);
};

export function LiveTile({ block, editor, upload }: MediaRenderProps & { upload: LiveTileState['upload'] }) {
  const layout = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.members.get(block.id) });
  const naturalShape = layout === 'naturalShape';
  const { files, editable } = useExtensionState(editorPropsExtension, { editor });
  const hidden = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.hidden.has(block.id) }) && !editable;
  const file = useMediaFile(editor, hidden ? '' : block.props.url, block.props.attachmentId);
  const preview = usePreviewImage(hidden || block.type === 'image' ? undefined : attachmentIdOf(block.props), files);
  const [editing, setEditing] = useState<EditedField>(null);
  const [playing, setPlaying] = useState(false);
  const [dragWidth, setDragWidth] = useState<number>();

  const src = file.status === 'ready' ? file.src : undefined;
  const plays = naturalShape && block.type === 'video' && !upload && !!src;
  const view: TileView =
    plays && playing
      ? { type: 'playing', src, onEnded: () => setPlaying(false) }
      : liveTileView(block, { file, upload, preview, lone: layout !== 'tile' });
  const resizable = naturalShape && editor.isEditable && shows(view);
  return (
    <FileTile
      block={block}
      view={view}
      naturalShape={naturalShape}
      resizedWidth={dragWidth ?? block.props.previewWidth}
      onOpen={() => void openAttachment(editor, block.id)}
      play={plays ? <PlayButton onClick={() => setPlaying(true)} /> : undefined}
      editingCaption={editing === 'caption'}
    >
      {resizable && <ResizeHandles block={block} editor={editor} onDrag={setDragWidth} />}
      {!upload && <MediaActions block={block} editor={editor} onEdit={setEditing} tile={layout === 'tile' ? 'grouped' : 'lone'} />}
      <MediaField block={block} editor={editor} editing={editing} onDone={() => setEditing(null)} />
    </FileTile>
  );
}
