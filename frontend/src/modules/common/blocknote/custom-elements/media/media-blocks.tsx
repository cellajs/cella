// review:unreviewed

import { audioParse, fileParse, imageParse, videoParse } from '@blocknote/core';
import { FilePanelExtension } from '@blocknote/core/extensions';
import { createReactBlockSpec, useExtension, useExtensionState } from '@blocknote/react';
import { Trash2Icon, UploadIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { mediaBlockConfigs } from 'shared/documents/blocknote-schema-configs';
import { mediaStorageOrigins } from 'shared/documents/media-ref';
import { isOriginIn } from 'shared/utils/url-origin';
import { getBlockPendingUpload } from '~/modules/attachment/helpers/pending-uploads';
import { editorPropsExtension } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { fileGroupExtension, fileGroupStore } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { FileRow } from '~/modules/common/blocknote/custom-elements/media/file-row';
import { isLoadableUrl, isTextFileBlock, type MediaRenderProps, showsPreview } from '~/modules/common/blocknote/custom-elements/media/media-props';
import {
  FilledMedia,
  MediaElement,
  PendingPlaceholder,
  previewWidthStyle,
  reservedBoxStyle,
} from '~/modules/common/blocknote/custom-elements/media/media-row';
import { LiveTile, StaticTile } from '~/modules/common/blocknote/custom-elements/media/media-tile';
import { uploaderNote, useUnclaimedFor } from '~/modules/common/blocknote/custom-elements/media/upload-liveness';
import { mediaUploadsExtension } from '~/modules/common/blocknote/uploads/media-uploads-extension';
import { getFileKind } from '~/modules/common/file-placeholder';
import { NamedText } from '~/modules/common/named-text';
import { Spinner } from '~/modules/common/spinner';

/** The static render's media block: drawn once from its props, the URL already resolved or absent. */
function StaticMedia({ block, editor }: MediaRenderProps) {
  const groups = fileGroupStore(editor).state;
  const layout = groups.members.get(block.id);
  if (layout) {
    return <StaticTile block={block} layout={layout} preview={groups.previews.get(block.id)} hidden={groups.hidden.has(block.id)} />;
  }
  const { url, caption } = block.props;
  if (!url) return null;

  const pending = getBlockPendingUpload(block.props);
  const previewed = !pending && showsPreview(block);
  return (
    <div className="bn-file-block-content-wrapper" style={previewed ? previewWidthStyle(block) : undefined}>
      {pending && <PendingPlaceholder pending={pending} props={block.props} />}
      {previewed && (
        <div className="bn-visual-media-wrapper">
          <MediaElement block={block} src={isLoadableUrl(url) ? url : undefined} />
        </div>
      )}
      {!pending && !previewed && (
        // `BlockNoteFullHtml` draws the row that opens into this box, after the one drawn here
        <div className="bn-text-file" data-text-file={isTextFileBlock(block) ? block.id : undefined}>
          <FileRow block={block} />
        </div>
      )}
      {caption && <p className="bn-file-caption">{caption}</p>}
    </div>
  );
}

/** An empty media block's upload button; styles.css hides it from a reader. */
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

// Left by a reload, a closed tab, or an undo and a redo; the static render shows nothing for it.
function UnfinishedUpload({ block, editor }: MediaRenderProps) {
  const { t } = useTranslation();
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
        {t('c:upload_again')}
      </button>
      <button
        type="button"
        className="bn-file-action"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.removeBlocks([block.id])}
      >
        <Trash2Icon className="size-4" />
        {t('c:remove')}
      </button>
    </div>
  );
  return (
    <div className="bn-file-block-content-wrapper">
      <FileRow block={block} actions={actions} note={t('c:upload_not_finished.text')} live />
    </div>
  );
}

function LiveMedia({ block, editor }: MediaRenderProps) {
  const uploading = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.uploading.has(block.id) });
  const uploader = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.elsewhere.get(block.id) });
  const claimedBefore = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.everClaimed.has(block.id) });
  const presenceLive = useExtensionState(editorPropsExtension, { editor, selector: (state) => state.presenceLive });
  const claimsComplete = useExtensionState(mediaUploadsExtension, { editor, selector: (state) => state.claimsComplete });
  const isTile = useExtensionState(fileGroupExtension, { editor, selector: (state) => state.members.has(block.id) });
  const { url, name, size } = block.props;
  // Any member can put any id in their presence: only a block without a file waits on that uploader.
  const elsewhere = !url && !uploading ? uploader : undefined;
  // An upload always sets a name and a size; a picture whose outside address was blanked keeps only its alt text.
  const fromUpload = !!name && size > 0;
  const unfinished = useUnclaimedFor(!url && !uploading && !elsewhere && fromUpload && presenceLive && claimsComplete, block.id, claimedBefore);
  if (isTile) {
    const upload = uploading || elsewhere ? { note: elsewhere && uploaderNote(elsewhere) } : null;
    return <LiveTile block={block} editor={editor} upload={upload} />;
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
  // Whether an upload still runs is unknown yet: show no action that would end it.
  return (
    <div className="bn-file-block-content-wrapper">
      <FileRow block={block} />
    </div>
  );
}

function MediaBlock({ block, editor }: MediaRenderProps) {
  return editor.headless ? <StaticMedia block={block} editor={editor} /> : <LiveMedia block={block} editor={editor} />;
}

/** Portable HTML for the clipboard and for a document sent as HTML; media the app's storage does not serve becomes a link. */
function ExternalMedia({ block }: MediaRenderProps) {
  const { url, name, caption, width, height, previewWidth } = block.props;
  if (!url) return <p>{name}</p>;

  // A media tag fetches in the page and in the app it is pasted into: any other host would learn who copied the block.
  // Judged by origin, not media grammar: a headless export knows no organization and would refuse a newsletter's keys.
  let media = <a href={url}>{name || url}</a>;
  if (showsPreview(block) && isOriginIn(url, mediaStorageOrigins())) {
    const box = width && height ? reservedBoxStyle(block.props) : undefined;
    if (block.type === 'image') media = <img src={url} alt={name} width={previewWidth} style={box} />;
    if (block.type === 'video') media = <video src={url} width={previewWidth} />;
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

const extensions = [mediaUploadsExtension(), fileGroupExtension(), editorPropsExtension()];

/** BlockNote's four file blocks, drawn by the app; their props are shared with the Yjs relay. */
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
