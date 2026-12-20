// review:unreviewed

import { useExtensionState } from '@blocknote/react';
import { CloudOffIcon } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { editorPropsExtension } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { FileRow } from '~/modules/common/blocknote/custom-elements/media/file-row';
import { MediaActions } from '~/modules/common/blocknote/custom-elements/media/media-actions';
import { type EditedField, MediaField, ResizeHandles } from '~/modules/common/blocknote/custom-elements/media/media-fields';
import {
  isTextFileBlock,
  type MediaBlockProps,
  type MediaBlockShape,
  type MediaRenderProps,
  showsPreview,
} from '~/modules/common/blocknote/custom-elements/media/media-props';
import { TextFileRow } from '~/modules/common/blocknote/custom-elements/media/text-file-row';
import { pendingText } from '~/modules/common/blocknote/custom-elements/media/upload-liveness';
import { useMediaFile } from '~/modules/common/blocknote/custom-elements/media/use-media-file';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';

/** Reserves the box from the stored pixel size: the document does not move when the file loads. A replaced file of another shape takes its own once it loads. */
const boxStyle = ({ width, height }: MediaBlockProps): CSSProperties | undefined =>
  width && height ? { aspectRatio: `auto ${width} / ${height}`, width: '100%', maxWidth: '100%', height: 'auto' } : undefined;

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
  const files = useExtensionState(editorPropsExtension, { editor, selector: (state) => state.files });
  const documentKey = useExtensionState(editorPropsExtension, { editor, selector: (state) => state.documentKey });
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
      {file.status !== 'pending' && !previewed && !isTextFileBlock(block) && <FileRow block={block} actions={actions} live />}
      {file.status !== 'pending' && !previewed && isTextFileBlock(block) && (
        <TextFileRow
          block={block}
          files={files}
          documentKey={documentKey}
          onFullScreen={() => void openAttachment(editor, block.id)}
          actions={(open) => <MediaActions block={block} editor={editor} onEdit={setEditing} open={open} />}
          live
        />
      )}
      <MediaField block={block} editor={editor} editing={editing} onDone={() => setEditing(null)} />
      {editing !== 'caption' && caption && <p className="bn-file-caption">{caption}</p>}
      {(file.status === 'pending' || previewed) && actions}
    </div>
  );
}
