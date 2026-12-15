// review:unreviewed

import { CloudOffIcon } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import type { PendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { FilePreview } from '~/modules/common/blocknote/custom-elements/media/file-preview';
import { MediaActions } from '~/modules/common/blocknote/custom-elements/media/media-actions';
import { type EditedField, MediaField, ResizeHandles } from '~/modules/common/blocknote/custom-elements/media/media-fields';
import {
  kindOf,
  type MediaBlockProps,
  type MediaBlockShape,
  type MediaRenderProps,
  showsPreview,
} from '~/modules/common/blocknote/custom-elements/media/media-props';
import { pendingText } from '~/modules/common/blocknote/custom-elements/media/upload-liveness';
import { useMediaFile } from '~/modules/common/blocknote/custom-elements/media/use-media-file';
import { textFormatName } from '~/modules/common/blocknote/helpers/text-file';
import { fileKindView } from '~/modules/common/file-placeholder';

/** Reserves the box from the stored pixel size: the document does not move when the file loads. */
const boxStyle = ({ width, height }: MediaBlockProps): CSSProperties | undefined =>
  width && height ? { aspectRatio: `${width} / ${height}`, width: '100%', maxWidth: '100%', height: 'auto' } : undefined;

/** The box of a file not showing yet: its stored ratio, at its stored width or the full width. */
export const reservedBoxStyle = ({ width, height, previewWidth }: MediaBlockProps): CSSProperties => ({
  aspectRatio: width && height ? `${width} / ${height}` : undefined,
  width: previewWidth ? `${previewWidth}px` : '100%',
  maxWidth: '100%',
  height: 'auto',
});

export function MediaElement({ block, src }: { block: MediaBlockShape; src: string | undefined }) {
  const { name } = block.props;
  if (block.type === 'image') return <img className="bn-visual-media" src={src} alt={name} style={boxStyle(block.props)} draggable={false} />;
  if (block.type === 'video') {
    return <video className="bn-visual-media" src={src} style={boxStyle(block.props)} controls draggable={false} />;
  }
  return <audio className="bn-audio" src={src} controls draggable={false} />;
}

interface FileRowProps {
  block: MediaBlockShape;
  /** Shown in place of the kind's icon. */
  state?: ReactNode;
  actions?: ReactNode;
  /** The upload's outcome, shown under the kind and size. */
  note?: string;
  /** True in a mounted editor, where a code preview gets its colors. */
  live?: boolean;
}

export function FileRow({ block, state, actions, note, live = false }: FileRowProps) {
  const { t } = useTranslation();
  const { name, mimeType, size, excerpt } = block.props;
  const kind = fileKindView(kindOf(block));
  const Icon = kind.icon;
  return (
    <div className="bn-file-row">
      <div className="bn-file-row-main">
        {state ?? <Icon className="size-5 shrink-0" strokeWidth={1.5} aria-hidden />}
        <span className="bn-file-row-name">{name}</span>
        {actions}
      </div>
      <span className="bn-file-meta bn-file-row-meta">
        {[textFormatName(name, mimeType, excerpt) ?? t(kind.label), size > 0 && formatBytes(size)].filter(Boolean).join(' · ')}
      </span>
      {note && <span className="bn-file-meta bn-file-row-meta">{note}</span>}
      {excerpt && <FilePreview name={name} mimeType={mimeType} excerpt={excerpt} size={size} live={live} />}
    </div>
  );
}

export function PendingPlaceholder({ pending, props }: { pending: PendingUpload; props: MediaBlockProps }) {
  const { t } = useTranslation();
  return (
    <div className="bn-pending-upload" title={t('c:appears_once_uploaded')} style={reservedBoxStyle(props)}>
      <CloudOffIcon className="size-5 shrink-0" strokeWidth={1.5} aria-hidden />
      <span>{pendingText(pending)}</span>
    </div>
  );
}

export const previewWidthStyle = (block: MediaBlockShape): CSSProperties | undefined =>
  block.type === 'audio' ? undefined : { width: block.props.previewWidth ? `${block.props.previewWidth}px` : 'fit-content' };

export function FilledMedia({ block, editor }: MediaRenderProps) {
  const file = useMediaFile(editor, block.props.url, block.props.attachmentId);
  const [editing, setEditing] = useState<EditedField>(null);
  const [dragWidth, setDragWidth] = useState<number>();
  const { caption } = block.props;

  const previewed = showsPreview(block) && file.status !== 'gone' && file.status !== 'pending';
  const resizable = previewed && block.type !== 'audio' && editor.isEditable;
  const style = previewed ? (dragWidth ? { width: `${dragWidth}px` } : previewWidthStyle(block)) : undefined;
  const actions = <MediaActions block={block} editor={editor} onEdit={setEditing} />;

  return (
    <div className="bn-file-block-content-wrapper" style={style}>
      {file.status === 'pending' && <PendingPlaceholder pending={file.pending} props={block.props} />}
      {previewed && (
        <div className="bn-visual-media-wrapper">
          <MediaElement block={block} src={file.status === 'ready' ? file.src : undefined} />
          {resizable && <ResizeHandles block={block} editor={editor} onDrag={setDragWidth} />}
        </div>
      )}
      {file.status !== 'pending' && !previewed && <FileRow block={block} actions={actions} live />}
      <MediaField block={block} editor={editor} editing={editing} onDone={() => setEditing(null)} />
      {editing !== 'caption' && caption && <p className="bn-file-caption">{caption}</p>}
      {(file.status === 'pending' || previewed) && actions}
    </div>
  );
}
