import { audioParse, fileParse, imageParse, videoParse } from '@blocknote/core';
import { FilePanelExtension } from '@blocknote/core/extensions';
import { createReactBlockSpec, useExtension, useExtensionState } from '@blocknote/react';
import i18n from 'i18next';
import { CloudOffIcon, PlayIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useState } from 'react';
import { attachmentIdOf, type MediaBlockType } from 'shared/blocknote';
import { mediaBlockConfigs } from 'shared/utils/blocknote-schema-configs';
import { fileKindOf, splitFileName } from 'shared/utils/file-kind';
import { formatBytes } from 'shared/utils/format-bytes';
import { mediaStorageOrigins } from 'shared/utils/media-ref';
import { otherHost } from 'shared/utils/url-origin';
import { fileKindView, getFileKind } from '~/modules/attachment/file-placeholder';
import { getBlockPendingUpload, type PendingUpload, pendingUploadMessage } from '~/modules/attachment/helpers/pending-uploads';
import { type RefContext, resolvePreviewImageUrl } from '~/modules/attachment/helpers/resolve-url';
import { findAttachmentInCache, useAttachmentUpdateMutation, useCachedAttachmentKey } from '~/modules/attachment/query';
import { fileGroupExtension, type MemberLayout } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { FilePreview } from '~/modules/common/blocknote/custom-elements/media/file-preview';
import { MediaActions } from '~/modules/common/blocknote/custom-elements/media/media-actions';
import { mediaUploadsExtension, type Uploader, uploadStartOf } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { useMediaFile } from '~/modules/common/blocknote/custom-elements/media/use-media-file';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { textFormatName } from '~/modules/common/blocknote/helpers/text-file';
import { titleMaxLength } from '~/modules/common/blocknote/helpers/title-document';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';
import { NamedText } from '~/modules/common/named-text';
import { Spinner } from '~/modules/common/spinner';
import { useCan } from '~/modules/entities/use-can';
import { focusOnMount } from '~/utils/focus-on-mount';

/** The props the four media blocks share; `showPreview` and `previewWidth` are those of a block that previews its file. */
interface MediaProps {
  url: string;
  name: string;
  caption: string;
  attachmentId: string;
  width: number;
  height: number;
  mimeType: string;
  size: number;
  excerpt: string;
  showPreview?: boolean;
  previewWidth?: number;
}

interface MediaBlockShape {
  id: string;
  type: MediaBlockType;
  props: MediaProps;
}

interface MediaRenderProps {
  block: MediaBlockShape;
  editor: AnyBlockNoteEditor;
}

const previews = (block: MediaBlockShape) => block.type !== 'file' && block.props.showPreview !== false;

/** An image's or a video's box, reserved from its stored pixel size: the document does not move when the file loads. */
const boxStyle = ({ width, height }: MediaProps): CSSProperties | undefined =>
  width && height ? { aspectRatio: `${width} / ${height}`, width: '100%', maxWidth: '100%', height: 'auto' } : undefined;

/** A reference the static render's second pass has turned into a URL; an attachment id or a storage key loads nothing. */
const isLoadableUrl = (url: string) => /^(https?:|blob:)/.test(url);

function MediaElement({ block, src }: { block: MediaBlockShape; src: string | undefined }) {
  const { name } = block.props;
  if (block.type === 'image') return <img className="bn-visual-media" src={src} alt={name} style={boxStyle(block.props)} draggable={false} />;
  if (block.type === 'video') {
    return (
      // biome-ignore lint/a11y/useMediaCaption: a user's upload carries no caption track
      <video className="bn-visual-media" src={src} style={boxStyle(block.props)} controls draggable={false} />
    );
  }
  // biome-ignore lint/a11y/useMediaCaption: a user's upload carries no caption track
  return <audio className="bn-audio" src={src} controls draggable={false} />;
}

interface FileRowProps {
  block: MediaBlockShape;
  /** Shown in place of the kind's icon, such as a spinner while the file uploads. */
  state?: ReactNode;
  actions?: ReactNode;
  /** A line under its kind and size: what became of its upload. */
  note?: string;
  /** In a mounted editor, where a code preview gets its colors. */
  live?: boolean;
}

/** A file as a row: the icon of its kind, its name and actions, then its kind and size, and a text file's first lines. */
function FileRow({ block, state, actions, note, live = false }: FileRowProps) {
  const { name, mimeType, size, excerpt } = block.props;
  const kind = getFileKind(mimeType || (block.type === 'file' ? undefined : block.type), name);
  const Icon = kind.icon;
  return (
    <div className="bn-file-row">
      <div className="bn-file-row-main">
        {state ?? <Icon className="size-5 shrink-0" strokeWidth={1.5} aria-hidden />}
        <span className="bn-file-row-name">{name}</span>
        {actions}
      </div>
      <span className="bn-file-row-meta">
        {[textFormatName(name, mimeType, excerpt) ?? i18n.t(kind.label), size > 0 && formatBytes(size)].filter(Boolean).join(' · ')}
      </span>
      {note && <span className="bn-file-row-meta">{note}</span>}
      {excerpt && <FilePreview name={name} mimeType={mimeType} excerpt={excerpt} size={size} live={live} />}
    </div>
  );
}

function PendingPlaceholder({ pending, props }: { pending: PendingUpload; props: MediaProps }) {
  const { key, params } = pendingUploadMessage(pending);
  const { width, height, previewWidth } = props;
  const style = { aspectRatio: width && height ? `${width} / ${height}` : undefined, width: previewWidth ? `${previewWidth}px` : '100%' };
  return (
    <div className="bn-pending-upload" title={i18n.t('c:appears_once_uploaded')} style={style}>
      <CloudOffIcon className="size-5 shrink-0" strokeWidth={1.5} aria-hidden />
      <span>{i18n.t(key, params)}</span>
    </div>
  );
}

const previewWidthStyle = (block: MediaBlockShape): CSSProperties | undefined =>
  block.type === 'audio' ? undefined : { width: block.props.previewWidth ? `${block.props.previewWidth}px` : 'fit-content' };

const kindMarkOf = (name: string) => {
  const { extension } = splitFileName(name);
  return extension.length <= 4 ? extension.toUpperCase() : undefined;
};

// An `image` view is also a video's poster or a document's first page, its source arriving once resolved; `video` shows the first frame.
type TileView =
  | { type: 'image'; src?: string }
  | { type: 'video'; src: string }
  | { type: 'playing'; src: string; onEnded: () => void }
  | { type: 'icon'; state?: ReactNode; note?: string }
  | { type: 'empty' };

const shows = (view: TileView) => view.type === 'image' || view.type === 'video' || view.type === 'playing';

// The box a lone picture or video takes unless resized: a phone screenshot stops at 480 high.
const ownShapeLimit = { width: 640, height: 480 };

/**
 * A lone picture's or video's box: its own shape within the limit and never past its pixels, or the width it was resized
 * to. A video of unknown shape and a file not showing yet reserve a landscape box; a picture of unknown size takes its own.
 */
const ownShapeStyle = (block: MediaBlockShape, view: TileView, resizedWidth?: number): CSSProperties | undefined => {
  const { width, height } = block.props;
  const known = width > 0 && height > 0;
  const ratio = known ? width / height : block.type === 'video' || view.type !== 'image' ? 16 / 9 : undefined;
  if (resizedWidth) return { width: `${resizedWidth}px`, aspectRatio: ratio };
  if (!ratio) return undefined;
  const fitted = Math.min(known ? width : ownShapeLimit.width, ownShapeLimit.width, ownShapeLimit.height * ratio);
  return { width: `${Math.round(fitted)}px`, aspectRatio: ratio };
};

interface FileTileProps {
  block: MediaBlockShape;
  view: TileView;
  /** A lone picture or video, in its box (`ownShapeStyle`); any other tile takes its row's height (media-styles.css). */
  ownShape?: { style: CSSProperties | undefined };
  /** Opens the file from the focused tile: in a mounted editor a tile takes focus. */
  onOpen?: () => void;
  /** A lone video's own play button, which plays it in place. */
  play?: ReactNode;
  /** The caption's field is open over the tile: a lone picture's caption line steps aside for it. */
  editingCaption?: boolean;
  /** The file's own actions and fields, over the tile. */
  children?: ReactNode;
}

function FileTile({ block, view, ownShape, onOpen, play, editingCaption = false, children }: FileTileProps) {
  const { name, mimeType, caption, size } = block.props;
  const kind = fileKindOf(mimeType || (block.type === 'file' ? undefined : block.type), name);
  const Icon = fileKindView(kind).icon;
  // A lone picture keeps its caption under it; a picture in a group shows its caption on a bar, and its name while it cannot show itself
  const captionBelow = !!ownShape && block.type === 'image';
  const label = (!captionBelow && caption) || (block.type === 'image' && shows(view) ? '' : splitFileName(name).base || name);
  const mark = block.type === 'image' ? undefined : kindMarkOf(name);
  const openOnKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    onOpen?.();
  };
  const tile = (
    <div
      className="bn-file-tile"
      style={ownShape?.style}
      data-type={block.type}
      data-view={view.type}
      data-scrim={(block.type === 'video' && shows(view)) || undefined}
      data-own-shape={ownShape ? '' : undefined}
      data-natural={(ownShape && !ownShape.style?.aspectRatio) || undefined}
    >
      <div className="bn-file-tile-face" title={name} {...(onOpen && { role: 'button', tabIndex: 0, 'aria-label': name, onKeyDown: openOnKey })}>
        {view.type === 'image' && (
          <img className="bn-file-tile-image" src={view.src} alt={block.type === 'image' && view.src ? name : ''} draggable={false} />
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
            {mark && (
              <span className="bn-file-tile-mark" data-kind={kind}>
                {mark}
                {size > 0 && <span className="bn-file-tile-size"> · {formatBytes(size)}</span>}
              </span>
            )}
            <span className="bn-file-tile-name">{label}</span>
          </span>
        )}
      </div>
      {/* Beside the face, not in it: its controls take their own keys and clicks */}
      {view.type === 'playing' && (
        // biome-ignore lint/a11y/useMediaCaption: a user's upload carries no caption track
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
      {view.type !== 'playing' && play}
      {children}
    </div>
  );
  if (!captionBelow) return tile;
  return (
    <div className="bn-file-own-shape">
      {tile}
      {caption && !editingCaption && <p className="bn-file-caption">{caption}</p>}
    </div>
  );
}

// Focused as it starts, for the keyboard that pressed play. The editor would take a press on it as one on its block and
// move focus off it: its controls keep their own presses.
const holdPlayingVideo = (video: HTMLVideoElement | null) => {
  if (!video) return;
  video.focus();
  const keep = (event: MouseEvent) => event.stopPropagation();
  video.addEventListener('mousedown', keep);
  return () => video.removeEventListener('mousedown', keep);
};

// The static render has no handler of its own: its click handler plays the source the button names (full-html.tsx).
function PlayButton({ onClick, src }: { onClick?: () => void; src?: string }) {
  return (
    <button type="button" className="bn-file-tile-play" aria-label={i18n.t('c:play')} data-play-src={src} onClick={onClick}>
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

// A lone file's tile has the room to say whose device holds the file; a tile of a group names it to a screen reader only.
const pendingView = (pending: PendingUpload, lone: boolean): TileView => {
  const { key, params } = pendingUploadMessage(pending);
  const message = i18n.t(key, params);
  return { type: 'icon', state: <CloudOffIcon className="size-6" strokeWidth={1.5} aria-label={message} />, note: lone ? message : undefined };
};

interface StaticTileProps {
  block: MediaBlockShape;
  layout: MemberLayout;
  preview?: string;
  hidden: boolean;
}

function StaticTile({ block, layout, preview, hidden }: StaticTileProps) {
  const pending = getBlockPendingUpload(block.props);
  const ownShape = layout === 'ownShape';
  // The first pass holds only references, which load nothing: an image or a video shows in the second.
  const src = !hidden && isLoadableUrl(block.props.url) ? block.props.url : undefined;
  const view: TileView = hidden ? { type: 'icon' } : pending ? pendingView(pending, layout !== 'tile') : tileView(block, src, preview);
  const style = ownShape ? { style: ownShapeStyle(block, view, block.props.previewWidth) } : undefined;
  const play = ownShape && block.type === 'video' && src ? <PlayButton src={src} /> : undefined;
  return <FileTile block={block} view={view} ownShape={style} play={play} />;
}

// Resolves again when the row's preview key arrives, as it does after a file uploaded elsewhere.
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
  file: ReturnType<typeof useMediaFile>;
  /** Set while its file uploads, here or on the device named in its note. */
  uploading: { note?: string } | null;
  preview: string | undefined;
  lone: boolean;
}

const liveTileView = (block: MediaBlockShape, { file, uploading, preview, lone }: LiveTileState): TileView => {
  if (uploading) return { type: 'icon', state: <Spinner size="sm" noDelay />, note: lone ? uploading.note : undefined };
  if (file.status === 'pending') return pendingView(file.pending, lone);
  if (file.status === 'gone') return { type: 'icon' };
  return tileView(block, file.status === 'ready' ? file.src : undefined, preview);
};

// A block another client removed meanwhile takes nothing.
const updateProps = (editor: AnyBlockNoteEditor, blockId: string, props: Partial<MediaProps>) => {
  if (editor.getBlock(blockId)) editor.updateBlock(blockId, { props });
};

function LiveTile({ block, editor, uploading }: MediaRenderProps & { uploading: LiveTileState['uploading'] }) {
  const layout = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.members.get(block.id) });
  const ownShape = layout === 'ownShape';
  const hidden = useExtensionState(fileGroupExtension, { editor, selector: (state) => !state.showsAllTiles && state.hidden.has(block.id) });
  const file = useMediaFile(editor, hidden ? '' : block.props.url, block.props.attachmentId);
  const media = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.media });
  const preview = usePreviewImage(hidden || block.type === 'image' ? undefined : attachmentIdOf(block.props), media);
  const [editing, setEditing] = useState<'name' | 'caption' | null>(null);
  const [playing, setPlaying] = useState(false);
  const [dragWidth, setDragWidth] = useState<number>();
  const saveCaption = (value: string) => {
    updateProps(editor, block.id, { caption: value });
    setEditing(null);
  };

  const src = file.status === 'ready' ? file.src : undefined;
  const plays = ownShape && block.type === 'video' && !uploading && !!src;
  const view: TileView =
    plays && playing
      ? { type: 'playing', src, onEnded: () => setPlaying(false) }
      : liveTileView(block, { file, uploading, preview, lone: layout !== 'tile' });
  const resizable = ownShape && editor.isEditable && shows(view);
  return (
    <FileTile
      block={block}
      view={view}
      ownShape={ownShape ? { style: ownShapeStyle(block, view, dragWidth ?? block.props.previewWidth) } : undefined}
      onOpen={() => void openAttachment(editor, block.id)}
      play={plays ? <PlayButton onClick={() => setPlaying(true)} /> : undefined}
      editingCaption={editing === 'caption'}
    >
      {resizable && <ResizeHandles block={block} editor={editor} onDrag={setDragWidth} />}
      {!uploading && <MediaActions block={block} editor={editor} onEdit={setEditing} tile={layout === 'tile' ? 'grouped' : 'lone'} />}
      {editing === 'name' && <NameField block={block} editor={editor} onDone={() => setEditing(null)} />}
      {editing === 'caption' && (
        <InlineField label={i18n.t('c:caption')} value={block.props.caption} onSave={saveCaption} onCancel={() => setEditing(null)} />
      )}
    </FileTile>
  );
}

/** A media block outside a mounted editor (the static render): drawn once from its props, the URL already resolved or absent. */
function StaticMedia({ block, editor }: MediaRenderProps) {
  const groups = editor.getExtension(fileGroupExtension)?.store.state;
  const layout = groups?.members.get(block.id);
  if (groups && layout) {
    return <StaticTile block={block} layout={layout} preview={groups.previews.get(block.id)} hidden={groups.hidden.has(block.id)} />;
  }
  const { url, caption } = block.props;
  if (!url) return null;

  const pending = getBlockPendingUpload(block.props);
  const showsPreview = !pending && previews(block);
  return (
    <div className="bn-file-block-content-wrapper" style={showsPreview ? previewWidthStyle(block) : undefined}>
      {pending && <PendingPlaceholder pending={pending} props={block.props} />}
      {showsPreview && (
        <div className="bn-visual-media-wrapper">
          <MediaElement block={block} src={isLoadableUrl(url) ? url : undefined} />
        </div>
      )}
      {!pending && !showsPreview && <FileRow block={block} />}
      {caption && <p className="bn-file-caption">{caption}</p>}
    </div>
  );
}

interface InlineFieldProps {
  label: string;
  value: string;
  onSave: (value: string) => void;
  onCancel: () => void;
}

/** One line of text edited in place on the file: its name or its caption. Enter and leaving the field save, Escape cancels. */
function InlineField({ label, value, onSave, onCancel }: InlineFieldProps) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      ref={focusOnMount}
      className="bn-file-field"
      aria-label={label}
      value={draft}
      maxLength={titleMaxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft.trim())}
      onKeyDown={(event) => {
        // The editor around it commits and closes on these keys.
        event.stopPropagation();
        if (event.key === 'Enter') onSave(draft.trim());
        if (event.key === 'Escape') onCancel();
      }}
    />
  );
}

interface NameFieldProps extends MediaRenderProps {
  onDone: () => void;
}

/** Renames the file in the document. Its attachment row takes the name too, where one is cached. */
function NameField({ block, editor, onDone }: NameFieldProps) {
  const row = findAttachmentInCache(attachmentIdOf(block.props) ?? '');
  const { base } = splitFileName(block.props.name);
  const rename = (name: string) => {
    const renamed = !!name && !!editor.getBlock(block.id);
    // The extension as the name writes it, its dot and case kept
    if (renamed) editor.updateBlock(block.id, { props: { name: `${name}${block.props.name.slice(base.length)}` } });
    onDone();
    return renamed;
  };
  const field = { label: i18n.t('c:name'), value: base, onCancel: onDone };
  return row ? <AttachmentNameField row={row} field={field} onRename={rename} /> : <InlineField {...field} onSave={rename} />;
}

interface AttachmentNameFieldProps {
  row: NonNullable<ReturnType<typeof findAttachmentInCache>>;
  field: Omit<InlineFieldProps, 'onSave'>;
  /** Renames the block; false when it wrote nothing (no name, or a block another client removed). */
  onRename: (name: string) => boolean;
}

function AttachmentNameField({ row, field, onRename }: AttachmentNameFieldProps) {
  const can = useCan();
  const update = useAttachmentUpdateMutation(row.tenantId, row.organizationId);
  const save = (name: string) => {
    // The document's own name changes whoever edits it; the row only for someone who may update it.
    if (onRename(name) && name !== row.name && can('update', 'attachment', row)) update.mutate({ id: row.id, ops: { name } });
  };
  return <InlineField {...field} onSave={save} />;
}

/** The handles that resize an image or a video. The width follows the pointer and is stored in `previewWidth` on release. */
function ResizeHandles({ block, editor, onDrag }: MediaRenderProps & { onDrag: (width: number | undefined) => void }) {
  const start = (side: 'left' | 'right') => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const startWidth = handle.parentElement?.clientWidth ?? 0;
    const startX = event.clientX;
    const maxWidth = editor.domElement?.firstElementChild?.clientWidth ?? Number.MAX_VALUE;
    let width = startWidth;
    handle.setPointerCapture(event.pointerId);

    const move = (moved: PointerEvent) => {
      const delta = side === 'left' ? startX - moved.clientX : moved.clientX - startX;
      width = Math.min(Math.max(startWidth + delta, 64), maxWidth);
      onDrag(width);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      onDrag(undefined);
      if (width !== startWidth) editor.updateBlock(block.id, { props: { previewWidth: width } });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  return (
    <>
      <div className="bn-resize-handle" style={{ left: '4px' }} onPointerDown={start('left')} />
      <div className="bn-resize-handle" style={{ right: '4px' }} onPointerDown={start('right')} />
    </>
  );
}

/** A media block that holds a file, in the editor: its preview or its row, a caption, and the file's own actions. */
function FilledMedia({ block, editor }: MediaRenderProps) {
  const file = useMediaFile(editor, block.props.url, block.props.attachmentId);
  const [editing, setEditing] = useState<'name' | 'caption' | null>(null);
  const [dragWidth, setDragWidth] = useState<number>();
  const { caption } = block.props;

  const showsPreview = previews(block) && file.status !== 'gone' && file.status !== 'pending';
  const resizable = showsPreview && block.type !== 'audio' && editor.isEditable;
  const style = showsPreview ? (dragWidth ? { width: `${dragWidth}px` } : previewWidthStyle(block)) : undefined;
  const saveCaption = (value: string) => {
    updateProps(editor, block.id, { caption: value });
    setEditing(null);
  };
  const actions = <MediaActions block={block} editor={editor} onEdit={setEditing} />;

  return (
    <div className="bn-file-block-content-wrapper" style={style}>
      {file.status === 'pending' && <PendingPlaceholder pending={file.pending} props={block.props} />}
      {showsPreview && (
        <div className="bn-visual-media-wrapper">
          <MediaElement block={block} src={file.status === 'ready' ? file.src : undefined} />
          {resizable && <ResizeHandles block={block} editor={editor} onDrag={setDragWidth} />}
        </div>
      )}
      {file.status !== 'pending' && !showsPreview && <FileRow block={block} actions={actions} live />}
      {editing === 'name' && <NameField block={block} editor={editor} onDone={() => setEditing(null)} />}
      {editing === 'caption' && <InlineField label={i18n.t('c:caption')} value={caption} onSave={saveCaption} onCancel={() => setEditing(null)} />}
      {editing !== 'caption' && caption && <p className="bn-file-caption">{caption}</p>}
      {(file.status === 'pending' || showsPreview) && actions}
    </div>
  );
}

/** An empty media block: the button that opens the upload dialog for it, which a reader never sees (styles.css). */
function AddFile({ block, editor }: MediaRenderProps) {
  const filePanel = useExtension(FilePanelExtension, { editor });
  const Icon = getFileKind(block.type === 'file' ? undefined : block.type).icon;
  const texts: Record<string, string> = editor.dictionary.file_blocks.add_button_text;
  return (
    <div className="bn-file-block-content-wrapper">
      <button
        type="button"
        className="bn-add-file-button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.isEditable && editor.transact(() => filePanel.showMenu(block.id))}
      >
        <span className="bn-add-file-button-icon">
          <Icon className="size-6" strokeWidth={1.5} aria-hidden />
        </span>
        <span className="bn-add-file-button-text">
          {/* A name without a file is an upload whose tab closed before it finished */}
          {block.props.name ? <NamedText i18nKey="c:upload_unfinished.text" name={block.props.name} /> : (texts[block.type] ?? texts.file)}
        </span>
      </button>
    </div>
  );
}

// What a reload, a closed tab or an undo then a redo leaves; the read view shows nothing for it
function UnfinishedUpload({ block, editor }: MediaRenderProps) {
  const filePanel = useExtension(FilePanelExtension, { editor });
  const actions = editor.isEditable && (
    <div className="bn-file-actions" data-pinned contentEditable={false}>
      <button
        type="button"
        className="bn-file-action"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.transact(() => filePanel.showMenu(block.id))}
      >
        <UploadIcon className="size-4" />
        {i18n.t('c:upload_again')}
      </button>
      <button
        type="button"
        className="bn-file-action"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.removeBlocks([block.id])}
      >
        <Trash2Icon className="size-4" />
        {i18n.t('c:remove')}
      </button>
    </div>
  );
  return (
    <div className="bn-file-block-content-wrapper">
      <FileRow block={block} actions={actions} note={i18n.t('c:upload_not_finished.text')} live />
    </div>
  );
}

// Presence comes late or not at all (a socket joining or reconnecting, HTTP, a relay that stores a write before passing it on)
const unclaimedGraceMs = 5_000;
// An upload ends within its 5-minute timeout, which starts after its token request
const uploadWindowMs = 6 * 60_000;

// An uploader on HTTP or reconnecting claims nothing this editor sees: a block never claimed here waits until its upload could have ended
const unclaimedWaitMs = (blockId: string, claimedBefore: boolean) => {
  const startedAt = claimedBefore ? null : uploadStartOf(blockId);
  if (startedAt === null) return unclaimedGraceMs;
  return Math.max(unclaimedGraceMs, uploadWindowMs - Math.max(0, Date.now() - startedAt));
};

function useUnclaimedFor(unclaimed: boolean, blockId: string, claimedBefore: boolean) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!unclaimed) return;
    const timer = setTimeout(() => setSettled(true), unclaimedWaitMs(blockId, claimedBefore));
    return () => {
      clearTimeout(timer);
      setSettled(false);
    };
  }, [unclaimed, blockId, claimedBefore]);
  return unclaimed && settled;
}

const uploaderNote = (uploader: Uploader) => {
  if (uploader.by === 'you') return i18n.t('c:uploading_on_your_other_device');
  return uploader.by === 'colleague' && uploader.name ? i18n.t('c:uploading_on_device', { name: uploader.name }) : undefined;
};

function LiveMedia({ block, editor }: MediaRenderProps) {
  const uploading = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.uploading.has(block.id) });
  const uploader = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.elsewhere.get(block.id) });
  const claimedBefore = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.everClaimed.has(block.id) });
  const claimsTell = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.presenceLive && state.claimsComplete });
  const tile = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.members.has(block.id) });
  const { url, name, size } = block.props;
  // Any member can put any id in their presence: only a block without its file waits on it
  const elsewhere = !url && !uploading ? uploader : undefined;
  // Every upload names its block's file and its size; a picture whose outside address was blanked keeps only its alt text
  const fromUpload = !!name && size > 0;
  const unfinished = useUnclaimedFor(!url && !uploading && !elsewhere && fromUpload && claimsTell, block.id, claimedBefore);
  if (tile) {
    const upload = uploading || elsewhere ? { note: elsewhere && uploaderNote(elsewhere) } : null;
    return <LiveTile block={block} editor={editor} uploading={upload} />;
  }
  if (uploading || elsewhere) {
    return (
      <div className="bn-file-block-content-wrapper">
        <FileRow block={block} state={<Spinner size="sm" noDelay />} note={elsewhere && uploaderNote(elsewhere)} />
      </div>
    );
  }
  if (url) return <FilledMedia block={block} editor={editor} />;
  if (!fromUpload) return <AddFile block={block} editor={editor} />;
  if (unfinished) return <UnfinishedUpload block={block} editor={editor} />;
  // Nobody can tell yet whether an upload still runs for it: no action that would end one
  return (
    <div className="bn-file-block-content-wrapper">
      <FileRow block={block} />
    </div>
  );
}

function MediaBlock({ block, editor }: MediaRenderProps) {
  return editor.headless ? <StaticMedia block={block} editor={editor} /> : <LiveMedia block={block} editor={editor} />;
}

/** A media block as portable HTML, for the clipboard and for a document sent as HTML; media from another host as a link to it. */
function ExternalMedia({ block }: MediaRenderProps) {
  const { url, name, caption, width, height, previewWidth } = block.props;
  if (!url) return <p>{name}</p>;

  // The export is built in the page, where media fetches its address: its host would learn who copied or dragged the block.
  // By the address's form, not the media grammar: a headless export knows no organization, where a newsletter's keys would read as refused.
  const host = otherHost(url, mediaStorageOrigins());
  let media = <a href={url}>{name || host || url}</a>;
  if (previews(block) && !host) {
    const box = width && height ? { ...boxStyle(block.props), width: previewWidth ? `${previewWidth}px` : '100%' } : undefined;
    if (block.type === 'image') media = <img src={url} alt={name} width={previewWidth} style={box} />;
    // biome-ignore lint/a11y/useMediaCaption: a user's upload carries no caption track
    if (block.type === 'video') media = <video src={url} width={previewWidth} />;
    // biome-ignore lint/a11y/useMediaCaption: a user's upload carries no caption track
    if (block.type === 'audio') media = <audio src={url} />;
  }
  if (!caption) return media;
  return (
    <figure>
      {media}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

const extensions = [mediaUploadsExtension(), fileGroupExtension()];

/**
 * The four file-carrying blocks, drawn by the app: BlockNote's node names and props (shared with the Yjs relay through
 * `mediaBlockConfigs`), its parse rules and class names, with a file's kind, size, upload state and actions on the block.
 */
export const mediaBlocks = {
  audio: createReactBlockSpec(
    mediaBlockConfigs.audio,
    { meta: { fileBlockAccept: ['audio/*'] }, render: MediaBlock, toExternalHTML: ExternalMedia, parse: audioParse({}), runsBefore: ['file'] },
    extensions,
  ),
  file: createReactBlockSpec(
    mediaBlockConfigs.file,
    { meta: { fileBlockAccept: ['*/*'] }, render: MediaBlock, toExternalHTML: ExternalMedia, parse: fileParse() },
    extensions,
  ),
  image: createReactBlockSpec(
    mediaBlockConfigs.image,
    { meta: { fileBlockAccept: ['image/*'] }, render: MediaBlock, toExternalHTML: ExternalMedia, parse: imageParse({}), runsBefore: ['file'] },
    extensions,
  ),
  video: createReactBlockSpec(
    mediaBlockConfigs.video,
    { meta: { fileBlockAccept: ['video/*'] }, render: MediaBlock, toExternalHTML: ExternalMedia, parse: videoParse({}), runsBefore: ['file'] },
    extensions,
  ),
};
