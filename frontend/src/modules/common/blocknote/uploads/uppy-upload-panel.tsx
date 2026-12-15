// review:unreviewed

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type UploadTemplateId } from 'shared';
import { uploadTemplates } from 'shared/transloadit-config';
import { isSystemUploadTemplate } from 'shared/upload-visibility';
import { parseUploadedAttachments } from '~/modules/attachment/helpers/parse-uploaded';
import {
  type CustomBlockMediaTypes,
  type CustomBlockNoteEditor,
  type EditorMedia,
  isMediaBlock,
  type MediaUpload,
} from '~/modules/common/blocknote/types';
import { addFileBlocks, attachmentBlockProps, type FileBlockProps, writeFileBlocks } from '~/modules/common/blocknote/uploads/file-blocks';
import { readFileFacts } from '~/modules/common/blocknote/uploads/file-facts';
import type { CustomUppyFile, Plugins, UploadResults } from '~/modules/common/uploader/types';
import { Uploader } from '~/modules/common/uploader/uploader';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/modules/ui/dialog';

const basicBlockTypes: Record<CustomBlockMediaTypes, { allowedFileTypes: string[]; plugins: Plugins }> = {
  image: { allowedFileTypes: appConfig.uploads.imageTypes, plugins: ['image-editor', 'screen-capture', 'webcam', 'url'] },
  video: { allowedFileTypes: ['video/*'], plugins: ['screen-capture', 'webcam', 'url'] },
  audio: { allowedFileTypes: ['audio/*'], plugins: ['audio', 'screen-capture', 'webcam', 'url'] },
  file: { allowedFileTypes: appConfig.uploads.attachmentTypes, plugins: ['screen-capture', 'webcam', 'url'] },
};

export interface UploadingMedia extends EditorMedia {
  upload: MediaUpload;
}

/** `blockId` is the media block to fill, or with `adds` the block the files go in at. */
export interface UploadTarget {
  blockId: string;
  adds: boolean;
}

/** For a template without attachment rows: each block takes the stored key of the exported image. */
const storedFileBlockProps = (results: Partial<UploadResults<UploadTemplateId>>, templateId: UploadTemplateId) => {
  const [exported] = uploadTemplates[templateId].use;
  return (results[exported] ?? []).map((file) => ({
    props: { name: file.original_name ?? file.name ?? '', url: file.url ?? '', mimeType: file.mime ?? undefined },
    factsId: file.user_meta.attachmentId,
  }));
};

/** Decides the dialog's restrictions: the block's type, or `file` for added files and a block that is gone. */
const mediaKindOf = (editor: CustomBlockNoteEditor, { blockId, adds }: UploadTarget): CustomBlockMediaTypes => {
  const block = adds ? undefined : editor.getBlock(blockId);
  return block && isMediaBlock(block) ? block.type : 'file';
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
    const blockType = mediaKindOf(editor, target);
    const { allowedFileTypes, plugins } = basicBlockTypes[blockType];
    const maxNumberOfFiles = 'persist' in upload ? appConfig.uploads.maxFilesPerUpload : 1;
    // A system upload belongs to no organization, so its token request names none.
    return {
      blockType,
      templateId,
      organizationId: isSystemUploadTemplate(templateId) ? undefined : organizationId,
      restrictions: { allowedFileTypes, maxNumberOfFiles },
      plugins,
    };
  });

  // Each file's facts (`readFileFacts`), read while it uploads, by attachment id.
  const factsRef = useRef(new Map<string, Partial<FileBlockProps>>());

  const onFileAdded = (file: CustomUppyFile) => {
    // Read during upload, so an image block reserves its box before the image loads.
    const { attachmentId } = file.meta;
    if (!attachmentId || !(file.data instanceof Blob)) return;
    void readFileFacts(file.data, file.type, file.name).then((facts) => factsRef.current.set(attachmentId, facts));
  };

  const onComplete = async (results: UploadResults<UploadTemplateId>) => {
    close();
    const { upload, organizationId } = media;
    const { blockId, adds } = target;
    const write = (files: FileBlockProps[]) => (adds ? addFileBlocks : writeFileBlocks)(editor, files, blockId);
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

  return (
    <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="md:max-w-xl">
        <DialogHeader>
          <DialogTitle className="h-6 min-w-0 truncate leading-6">
            {t('c:upload_resource', { resource: t(`c:${request.blockType}`, { count: request.restrictions.maxNumberOfFiles }) })}
          </DialogTitle>
        </DialogHeader>
        <Uploader request={request} events={{ onFileAdded, onComplete, onFailed: close }} />
      </DialogContent>
    </Dialog>
  );
}
