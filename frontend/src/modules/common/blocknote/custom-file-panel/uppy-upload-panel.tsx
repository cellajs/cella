// review status:unreviewed

import { FilePanelExtension } from '@blocknote/core/extensions';
import { useBlockNoteEditor, useExtension, useExtensionState } from '@blocknote/react';
import type { AssemblyResponse } from '@uppy/transloadit';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type UploadTemplateId } from 'shared';
import { uploadTemplates } from 'shared/transloadit-config';
import { isSystemUploadTemplate, maxFilesPerUpload } from 'shared/upload-visibility';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { parseUploadedAttachments } from '~/modules/attachment/helpers/parse-uploaded';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { mediaUploadsExtension, setAddAt } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import {
  addFileBlocks,
  attachmentBlockProps,
  type FileBlockProps,
  readFileFacts,
  writeFileBlocks,
} from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { focusEditor } from '~/modules/common/blocknote/helpers/focus-editor';
import {
  type CustomBlockMediaTypes,
  type CustomBlockNoteEditor,
  type EditorMedia,
  isMediaBlock,
  type MediaUpload,
} from '~/modules/common/blocknote/types';
import { Spinner } from '~/modules/common/spinner';
import { createUppy, registerUppyPlugins } from '~/modules/common/uploader/helpers/uppy-helpers';
import { type CustomUppy, type Plugins, type UploadResults, uploadResultsOf } from '~/modules/common/uploader/types';
import { UploadPanel } from '~/modules/common/uploader/upload-panel';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/modules/ui/dialog';

const basicBlockTypes: Record<CustomBlockMediaTypes, { allowedFileTypes: string[]; plugins: Plugins }> = {
  image: { allowedFileTypes: ['image/*'], plugins: ['image-editor', 'screen-capture', 'webcam', 'url'] },
  video: { allowedFileTypes: ['video/*'], plugins: ['screen-capture', 'webcam', 'url'] },
  audio: { allowedFileTypes: ['audio/*'], plugins: ['audio', 'screen-capture', 'webcam', 'url'] },
  file: { allowedFileTypes: ['*/*'], plugins: ['screen-capture', 'webcam', 'url'] },
};

export type UploadingMedia = EditorMedia & { upload: MediaUpload };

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

interface UppyFilePanelProps {
  media: UploadingMedia;
  target: UploadTarget;
  editor: CustomBlockNoteEditor;
  /** Called once the dialog has closed. */
  onClose: () => void;
}

export function UppyFilePanel({ media, target, editor, onClose }: UppyFilePanelProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const { upload, organizationId } = media;
  const keepsRows = 'persist' in upload;
  const templateId = keepsRows ? 'attachment' : upload.templateId;

  const targetKey = `${target.adds ? 'add' : 'fill'}:${target.blockId}`;
  // Read once per target: a remounted editor may no longer hold its block, and a changed kind rebuilds Uppy.
  const [kindFor, setKindFor] = useState(() => ({ targetKey, kind: mediaKindOf(editor, target) }));
  if (kindFor.targetKey !== targetKey) setKindFor({ targetKey, kind: mediaKindOf(editor, target) });
  const blockType = kindFor.kind;

  // Each file's facts (`readFileFacts`), read while it uploads, by attachment id.
  const factsRef = useRef(new Map<string, Partial<FileBlockProps>>());

  const [uppy, setUppy] = useState<CustomUppy | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  // A new target reopens the dialog; the Uppy instance stays until the block kind changes.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const open = closedFor !== targetKey;
  const close = () => setClosedFor(targetKey);

  const handleUploadError = useEffectEvent((error: Error) => {
    console.error('Upload error:', error);
    close();
  });

  const handleAssemblyComplete = useEffectEvent(async (assembly: AssemblyResponse) => {
    // A failed assembly reaches the error listener, which closes the panel
    if (assembly.error) return;
    close();

    const { blockId, adds } = target;
    const write = (files: FileBlockProps[]) => (adds ? addFileBlocks : writeFileBlocks)(editor, files, blockId);
    const results = uploadResultsOf(assembly);
    const facts = factsRef.current;
    if (!keepsRows) {
      return write(storedFileBlockProps(results, templateId).map(({ props, factsId }) => ({ ...props, ...(factsId && facts.get(factsId)) })));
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
  });

  useEffect(() => {
    let isMounted = true;
    let localUppy: CustomUppy | null = null;
    setIsInitializing(true);

    const { allowedFileTypes, plugins } = basicBlockTypes[blockType];
    const { defaultRestrictions } = appConfig.uppy;
    const manyFiles = keepsRows && { maxNumberOfFiles: maxFilesPerUpload, maxTotalFileSize: maxFilesPerUpload * defaultRestrictions.maxFileSize };

    createUppy(
      { restrictions: { ...defaultRestrictions, allowedFileTypes, ...manyFiles } },
      // A system upload belongs to no organization, so its token request names none.
      { templateId, organizationId: isSystemUploadTemplate(templateId) ? undefined : organizationId },
    )
      .then((created) => {
        localUppy = created;
        created
          .on('error', (error) => handleUploadError(error))
          .on('file-added', async (file) => {
            // Read during upload, so an image block reserves its box before the image loads.
            if (!file.meta.attachmentId || !(file.data instanceof Blob)) return;
            factsRef.current.set(file.meta.attachmentId, await readFileFacts(file.data, file.type, file.name));
          })
          .on('transloadit:complete', (assembly) => void handleAssemblyComplete(assembly));

        registerUppyPlugins(created, plugins, templateId);

        if (isMounted) setUppy(created);
        else created.destroy();
      })
      .catch((error) => console.error('Failed to initialize upload:', error))
      .finally(() => {
        if (isMounted) setIsInitializing(false);
      });

    return () => {
      isMounted = false;
      setUppy(null);
      localUppy?.destroy();
    };
  }, [blockType, organizationId, templateId, keepsRows]);

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && close()} onOpenChangeComplete={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="md:max-w-xl">
        <DialogHeader>
          <DialogTitle className="h-6 min-w-0 truncate leading-6">
            {t('c:upload_resource', { resource: t(`c:${blockType}`, { count: keepsRows ? maxFilesPerUpload : 1 }) })}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription className="hidden">{isOnline ? t('c:loading') : t('c:offline')}</DialogDescription>

        {uppy ? (
          <UploadPanel uppy={uppy} plugins={basicBlockTypes[blockType].plugins} />
        ) : (
          <div className="text-muted-foreground flex h-100 flex-col items-center justify-center gap-2 text-sm">
            {isInitializing ? <Spinner noDelay /> : null}
            <span>{isOnline ? t('c:loading') : t('c:offline')}</span>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The fallback inside the editor subtree when no upload host is present. */
export function InlineUppyFilePanel({ media, target }: { media: UploadingMedia; target: UploadTarget }) {
  const editor = useBlockNoteEditor(customSchema);
  const filePanel = useExtension(FilePanelExtension);
  return (
    <UppyFilePanel
      media={media}
      target={target}
      editor={editor}
      onClose={() => {
        filePanel.closeMenu();
        setAddAt(editor, null);
        focusEditor(editor);
      }}
    />
  );
}

/** The "Add files" dialog inside the editor subtree, when no upload host is present. */
export function InlineAddFilesPanel({ media }: { media: UploadingMedia }) {
  const addAt = useExtensionState(mediaUploadsExtension, { selector: (state) => state.addAt });
  return addAt === null ? null : <InlineUppyFilePanel media={media} target={{ blockId: addAt, adds: true }} />;
}
