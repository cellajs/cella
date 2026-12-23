// review:unreviewed

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type UploadTemplateId } from 'shared';
import type { MediaLook } from 'shared/documents/blocknote-schema-configs';
import { uploadTemplates } from 'shared/transloadit-config';
import { isSystemUploadTemplate } from 'shared/upload-visibility';
import { readLinkAttachment } from '~/modules/attachment/helpers/link-attachment';
import { parseUploadedAttachments } from '~/modules/attachment/helpers/parse-uploaded';
import {
  type CustomBlockMediaTypes,
  type CustomBlockNoteEditor,
  type EditorMedia,
  isMediaBlock,
  type MediaUpload,
} from '~/modules/common/blocknote/types';
import {
  addFileBlocks,
  addLinkBlock,
  attachmentBlockProps,
  type FileBlockProps,
  isAttachmentMedia,
  writeFileBlocks,
} from '~/modules/common/blocknote/uploads/file-blocks';
import { readFileFacts } from '~/modules/common/blocknote/uploads/file-facts';
import { toaster } from '~/modules/common/toaster/toaster';
import { restrictionNote } from '~/modules/common/uploader/helpers/restriction-note';
import type { CustomUppyFile, Plugins, UploadResults } from '~/modules/common/uploader/types';
import { Uploader } from '~/modules/common/uploader/uploader';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/modules/ui/dialog';

interface UploadKind {
  /** The dialog's title: "Upload" with a `common` noun, or the slash menu entry's own name. */
  title: { resource: 'image' | 'video' | 'audio' | 'file' | 'attachment' } | { name: 'c:inline_image' };
  allowedFileTypes: string[];
  plugins: Plugins;
}

/** What a dialog takes: a block's own kind when it fills that block, or by look what it adds. */
const uploadKinds: Record<CustomBlockMediaTypes | MediaLook, UploadKind> = {
  image: {
    title: { resource: 'image' },
    allowedFileTypes: appConfig.uploads.imageTypes,
    plugins: ['image-editor', 'screen-capture', 'webcam', 'url'],
  },
  video: { title: { resource: 'video' }, allowedFileTypes: ['video/*'], plugins: ['screen-capture', 'webcam', 'url'] },
  audio: { title: { resource: 'audio' }, allowedFileTypes: ['audio/*'], plugins: ['audio', 'screen-capture', 'webcam', 'url'] },
  file: { title: { resource: 'file' }, allowedFileTypes: appConfig.uploads.attachmentTypes, plugins: ['screen-capture', 'webcam', 'url'] },
  // No Link source: people paste a video page there, which only the attachment dialog turns into a card.
  inline: {
    title: { name: 'c:inline_image' },
    allowedFileTypes: appConfig.uploads.imageTypes,
    plugins: ['image-editor', 'screen-capture', 'webcam'],
  },
  tile: { title: { resource: 'attachment' }, allowedFileTypes: appConfig.uploads.attachmentTypes, plugins: ['screen-capture', 'webcam', 'url'] },
};

export interface UploadingMedia extends EditorMedia {
  upload: MediaUpload;
}

/** `blockId` is the media block to fill, or with `adds` the block the files go in at, a picture or a video among them with `look`. */
export type UploadTarget = { blockId: string; adds: false } | { blockId: string; adds: true; look: MediaLook };

/** For a template without attachment rows: each block takes the stored key of the exported image. */
const storedFileBlockProps = (results: Partial<UploadResults<UploadTemplateId>>, templateId: UploadTemplateId) => {
  const [exported] = uploadTemplates[templateId].use;
  return (results[exported] ?? []).map((file) => ({
    props: { name: file.original_name ?? file.name ?? '', url: file.url ?? '', mimeType: file.mime ?? undefined },
    factsId: file.user_meta.attachmentId,
  }));
};

/** Decides the dialog's restrictions: the look of what it adds, the type of the block it fills, or `file` for a block that is gone. */
const uploadKindOf = (editor: CustomBlockNoteEditor, target: UploadTarget): UploadKind => {
  if (target.adds) return uploadKinds[target.look];
  const block = editor.getBlock(target.blockId);
  return uploadKinds[block && isMediaBlock(block) ? block.type : 'file'];
};

interface EditorUploadDialogProps {
  media: UploadingMedia;
  target: UploadTarget;
  editor: CustomBlockNoteEditor;
  /** Called once the dialog has closed. */
  onClose: () => void;
}

/** The host keys it by target: the request is built once, when a remounted editor may still hold the block. */
export function EditorUploadDialog({ media, target, editor, onClose }: EditorUploadDialogProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);

  const [request] = useState(() => {
    const { upload, organizationId } = media;
    const templateId = 'persist' in upload ? 'attachment' : upload.templateId;
    const { title, allowedFileTypes, plugins } = uploadKindOf(editor, target);
    const maxNumberOfFiles = 'persist' in upload ? appConfig.uploads.maxFilesPerUpload : 1;
    // A system upload belongs to no organization, so its token request names none.
    return {
      title,
      templateId,
      organizationId: isSystemUploadTemplate(templateId) ? undefined : organizationId,
      restrictions: { allowedFileTypes, maxNumberOfFiles },
      plugins,
    };
  });

  // Each file's facts (`readFileFacts`), read while it uploads, by attachment id.
  const factsRef = useRef(new Map<string, Partial<FileBlockProps>>());
  // Where the dialog adds next: after what it added last.
  const addAtRef = useRef(target.blockId);

  const onFileAdded = (file: CustomUppyFile) => {
    // Read during upload, so an image block reserves its box before the image loads.
    const { attachmentId } = file.meta;
    if (!attachmentId || !(file.data instanceof Blob)) return;
    void readFileFacts(file.data, file.type, file.name).then((facts) => factsRef.current.set(attachmentId, facts));
  };

  const onComplete = async (results: UploadResults<UploadTemplateId>) => {
    close();
    const { upload, organizationId } = media;
    const write = (files: FileBlockProps[]) => {
      if (target.adds) addAtRef.current = addFileBlocks(editor, files, addAtRef.current, target.look);
      else writeFileBlocks(editor, files, target.blockId);
    };
    const facts = factsRef.current;
    if (!('persist' in upload)) {
      return write(storedFileBlockProps(results, request.templateId).map(({ props, factsId }) => ({ ...props, ...(factsId && facts.get(factsId)) })));
    }

    // Parse once so the block reference and the persisted entity share the same id.
    const attachments = parseUploadedAttachments(results, organizationId);
    // A block names its row only once the row exists: a host keeps only the ids of rows it finds.
    const persisted = await Promise.resolve(upload.persist(attachments)).then(
      () => true,
      () => false,
    );
    if (!persisted) return;
    write(attachments.map((attachment) => ({ ...attachmentBlockProps(attachment, upload.mediaMode), ...facts.get(attachment.id) })));
  };

  // Only a dialog that adds tiles to a document with attachment rows takes a web page as a link.
  const linkMedia = appConfig.has.linkCards && target.adds && target.look === 'tile' && isAttachmentMedia(media) ? media : undefined;
  // The link becomes a tile at once, with no upload; the dialog closes when nothing else waits in its queue.
  const onLink =
    linkMedia &&
    (async (link: string, alone: boolean) => {
      const attachment = await readLinkAttachment(link, linkMedia);
      if (!attachment) return false;
      const persisted = await Promise.resolve(linkMedia.upload.persist([attachment])).then(
        () => true,
        () => false,
      );
      if (!persisted) return true;
      addAtRef.current = addLinkBlock(editor, attachment, addAtRef.current);
      if (alone) close();
      else toaster.success(t('c:link_added'));
      return true;
    });

  return (
    <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="upload-dialog-height flex flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="title-line">
            {'name' in request.title
              ? t(request.title.name)
              : t('c:upload_resource', { resource: t(`c:${request.title.resource}`, { count: request.restrictions.maxNumberOfFiles }) })}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription>{restrictionNote(t, request.restrictions)}</DialogDescription>
        <Uploader request={request} events={{ onFileAdded, onComplete, onLink, onFailed: close }} />
      </DialogContent>
    </Dialog>
  );
}
