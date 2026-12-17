// review:unreviewed

import '@blocknote/shadcn/style.css';
import '~/modules/common/blocknote/styles.css';

import type { Dictionary } from '@blocknote/core';
import * as blocknoteLocales from '@blocknote/core/locales';
import { withCollaboration } from '@blocknote/core/yjs';
import { EmojiPickerController, useCreateBlockNote, useExtensionState } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import i18n from 'i18next';
import { type MouseEventHandler, type RefObject, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { findSummarySource } from 'shared/documents/derive-description-core';
import { objectKeys } from 'shared/utils/object-keys';
import type { Awareness } from 'y-protocols/awareness';
import type { XmlFragment } from 'yjs';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import type { TKey } from '~/lib/i18n-locales';
import { resolveBlockNoteFileRef } from '~/modules/attachment/helpers/resolve-url';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { checklistExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import { headingLevelsExtension } from '~/modules/common/blocknote/custom-elements/heading-levels/heading-levels-extension';
import { editorPropsStore } from '~/modules/common/blocknote/custom-elements/media/editor-props-extension';
import { fileGroupDropPosition } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { FileGroupFooters } from '~/modules/common/blocknote/custom-elements/media/file-group-footer';
import { MentionMenu } from '~/modules/common/blocknote/custom-elements/mention/mention-menu';
import { CustomSideMenu } from '~/modules/common/blocknote/custom-side-menu/side-menu';
import { type DocumentFill, documentGuardExtension } from '~/modules/common/blocknote/document-guard-extension';
import { EditorStatus } from '~/modules/common/blocknote/editor-status';
import { findClickedMediaBlockId, getParsedContent } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { handleEditorKeys } from '~/modules/common/blocknote/helpers/editor-keys';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { pastedTextMaxLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { shadCNComponents } from '~/modules/common/blocknote/helpers/shad-cn';
import { isToggleStoredOpen, notifyToggleStates, toggleBlockId, toggleButtonSelector } from '~/modules/common/blocknote/helpers/toggle-state';
import { useDocumentCommit } from '~/modules/common/blocknote/hooks/use-document-commit';
import { useSmartBlur } from '~/modules/common/blocknote/hooks/use-smart-blur';
import { useUntrustedMediaWarning } from '~/modules/common/blocknote/hooks/use-untrusted-media-warning';
import { CustomFormattingToolbar } from '~/modules/common/blocknote/menus/formatting-toolbar';
import { CustomSlashMenu } from '~/modules/common/blocknote/menus/slash-menu';
import { type PasteContext, pasteByKind } from '~/modules/common/blocknote/paste-handler';
import { pasteScrollExtension } from '~/modules/common/blocknote/paste-scroll-extension';
import { syntaxHighlighter } from '~/modules/common/blocknote/syntax-highlighter';
import { type CustomBlockNoteEditor, type DocumentFiles, type EditorProps, isMediaBlockType } from '~/modules/common/blocknote/types';
import { undoSelectionExtension } from '~/modules/common/blocknote/undo-selection-extension';
import { type AttachmentMedia, isAttachmentMedia } from '~/modules/common/blocknote/uploads/file-blocks';
import { fileEntryExtension } from '~/modules/common/blocknote/uploads/file-entry-extension';
import { setAddAt, setUploadsDocument, uploadsStore, watchUploadsElsewhere } from '~/modules/common/blocknote/uploads/media-uploads-extension';
import { pastedMediaExtension } from '~/modules/common/blocknote/uploads/pasted-media-extension';
import { settleUploads } from '~/modules/common/blocknote/uploads/settled-document';
import { EditorFilePanel } from '~/modules/common/blocknote/uploads/upload-host';
import type { UploadingMedia } from '~/modules/common/blocknote/uploads/uppy-upload-panel';
import { useUIStore } from '~/modules/common/ui-store';
import type { DocumentHold } from '~/modules/common/yjs/document-hold';
import { userStore } from '~/modules/user/user-store';
import type { QueryOrgContext } from '~/query/types';
import { cn } from '~/utils/cn';

/** Yjs connection and cursor identity: an editor that gets this bundle is collaborative. */
export interface CollaborationBundle {
  /** BlockNote reads only a provider's awareness; pass the connection's, which outlives a switch of transport. */
  provider: { awareness: Awareness };
  fragment: XmlFragment;
  user: { name: string; color: string };
  /** Holds the Yjs document so an upload into these blocks can write its file in after this editor is gone. */
  holdDocument?: (blockIds: string[]) => DocumentHold | null;
  /** True while presence reaches this editor; only then does an unclaimed file block show as an unfinished upload. */
  presenceLive?: boolean;
}

export interface BlockNoteContentApi {
  /** The open editor document as the stored blocks JSON. */
  getContent: () => string;
  /** The summary block is the first non-checklist text block. */
  focusSummaryEnd: () => void;
  /** Relies on the editor laying out like the static view. */
  placeCursorAtPoint: (clientX: number, clientY: number) => void;
  /** False when the block is no checklist item. */
  toggleChecklist: (blockId: string) => boolean;
  /** Sets each toggle to its stored state, which a static render may have changed after the editor drew the toggle. */
  syncToggles: () => void;
  /** Commits the document like a blur: a cache patch while collaborative, a write for a changed standalone editor. */
  commit: () => void;
  /** Opens the upload dialog; files go at the cursor, or at the end when the document was never focused. */
  addFiles: () => void;
  /** Reads the uploads once, with no subscription: safe in a render React may discard. */
  hasUploads: () => boolean;
  /** Resolves once this editor's uploads end; undefined when none is running. */
  uploadsSettled: () => Promise<void> | undefined;
  /** Drops the write waiting for a typing pause: after a form reset, the unmount would write the old document back. */
  discardPendingWrite: () => void;
}

interface BlockNoteProps extends EditorProps {
  onCommit: (strBlocks: string) => void;
  autoFocus?: boolean;
  /** Calls `onCommit` on every change; otherwise only on blur, Escape or Cmd+Enter. */
  commitOnEveryChange?: boolean;
  collaboration?: CollaborationBundle;
  contentApiRef?: RefObject<BlockNoteContentApi | null>;
  onEditorReady?: () => void;
}

const blockTypes = objectKeys(customSchema.blockSpecs);

const userDictionary = (): Dictionary => {
  const user = userStore.getState().user;
  if (!user) return { ...blocknoteLocales.en };

  // Not `in`: with one app language it narrows the fallback branch to never
  const locale = Object.hasOwn(blocknoteLocales, user.languageCode) ? blocknoteLocales[user.languageCode] : blocknoteLocales.en;

  return { ...locale };
};

/** BlockNote's texts; with `manyFiles` the media slash items and an empty block's button read in the plural. */
const getDictionary = (manyFiles: boolean): Dictionary => {
  const dictionary = userDictionary();
  if (!manyFiles) return dictionary;
  const { slash_menu, file_blocks } = dictionary;
  const plural = (type: 'file' | 'image' | 'video') => i18n.t(`c:${type}`, { count: appConfig.uploads.maxFilesPerUpload });
  const add = (type: 'file' | 'image' | 'video') => i18n.t('c:add_resource', { resource: plural(type) });
  return {
    ...dictionary,
    slash_menu: {
      ...slash_menu,
      file: { ...slash_menu.file, title: plural('file') },
      image: { ...slash_menu.image, title: plural('image') },
      video: { ...slash_menu.video, title: plural('video') },
    },
    file_blocks: {
      ...file_blocks,
      add_button_text: { ...file_blocks.add_button_text, file: add('file'), image: add('image'), video: add('video') },
    },
  };
};

export function BlockNote({
  id,
  className,
  defaultValue = '',
  trailingBlock = false,
  dense = false,
  headingLevels = [1, 2, 3],
  editable = true,
  autoFocus = false,
  sideMenu = true,
  slashMenu = true,
  formattingToolbar = true,
  excludeBlockTypes,
  titlePlaceholder,
  ariaLabel,
  extensions,
  members,
  files,
  upload: givenUpload,
  commitOnEveryChange = false,
  collaboration,
  contentApiRef,
  onEditorReady,
  showFillStatus = true,
  onCommit,
  onEscape,
  onCmdEnter,
  onFocus,
}: BlockNoteProps) {
  const mode = useUIStore((state) => state.mode);
  const isMobile = useBreakpointBelow('sm');

  const collaborative = !!collaboration;
  const containerRef = useRef<HTMLDivElement>(null);

  // Without an upload, no media block is offered: BlockNote's panel only embeds a URL, which the media grammar refuses.
  const upload = appConfig.has.uploads ? givenUpload : undefined;
  const uploadingMedia: UploadingMedia | undefined =
    files && upload ? { organizationId: files.organizationId, tenantId: files.tenantId, upload } : undefined;
  // A boolean, not `upload`: a host builds its upload anew per render, and a new object would rebuild the menus' items.
  const canUpload = !!uploadingMedia;
  const allowedBlockTypes = blockTypes.filter(
    (type) => !excludeBlockTypes?.includes(type) && (isMediaBlockType(type) ? canUpload : type !== 'linkCard' || appConfig.has.linkCards),
  );

  // Pasted or dropped files and long pastes become attachment rows; a mode without rows leaves files to the dialog.
  const getMedia = useLatestCallback(() => (isAttachmentMedia(uploadingMedia) ? uploadingMedia : undefined));
  const getFiles = useLatestCallback(() => files);
  // The API reads a card in the document's organization, which only a document of a tenant has.
  const getLinkCardOrgContext = useLatestCallback(() =>
    allowedBlockTypes.includes('linkCard') && files?.tenantId ? { tenantId: files.tenantId, organizationId: files.organizationId } : undefined,
  );

  const editor = useCreateBlockNote(
    editorOptions({
      defaultValue,
      collaboration,
      autoFocus,
      trailingBlock,
      headingLevels,
      extensions,
      ariaLabel,
      dictionary: getDictionary(isAttachmentMedia(uploadingMedia)),
      getFiles,
      getMedia,
      getLinkCardOrgContext,
    }),
  );

  const holdDocument = useLatestCallback((blockIds: string[]) => collaboration?.holdDocument?.(blockIds) ?? null);

  // A layout cleanup runs before BlockNoteView unmounts the editor: the view and its Yjs binding still take a change
  useLayoutEffect(() => {
    setUploadsDocument(editor, { unmounted: false, holdDocument });
    return () => {
      if (collaborative) {
        // First, like BlockNote's unmount: a block `settleUploads` adds renders in a microtask, not by flushSync
        editor._tiptapEditor.isEditorContentInitialized = false;
        settleUploads(editor);
      }
      setUploadsDocument(editor, { unmounted: true, holdDocument });
    };
  }, [collaborative, editor, holdDocument]);

  const awareness = collaboration?.provider.awareness;
  useEffect(() => (awareness ? watchUploadsElsewhere(editor, awareness) : undefined), [awareness, editor]);
  // A standalone editor document has no other writer
  const tenantId = files?.tenantId;
  const organizationId = files?.organizationId;
  const documentKey = files?.documentKey;
  const presenceLive = collaboration ? !!collaboration.presenceLive : true;
  useEffect(() => {
    editorPropsStore(editor).setState({ files: { tenantId, organizationId }, documentKey, editable, presenceLive });
  }, [editor, tenantId, organizationId, documentKey, editable, presenceLive]);

  const checkUntrustedMedia = useUntrustedMediaWarning({ organizationId: files?.organizationId }, collaborative);

  const { commit, onBlur, onChange, discardPendingWrite } = useDocumentCommit({
    editor,
    defaultValue,
    onCommit,
    editable,
    collaborative,
    commitOnEveryChange,
    checkUntrustedMedia,
  });

  // Once the document was focused, its cursor says where new files go.
  const hasFocusedRef = useRef(false);
  const addFiles = useLatestCallback(() => {
    if (!upload || !editor.isEditable) return;
    const at = hasFocusedRef.current ? editor.getTextCursorPosition().block : editor.document[editor.document.length - 1];
    setAddAt(editor, at.id);
  });

  useImperativeHandle(
    contentApiRef,
    () => ({
      getContent: () => JSON.stringify(editor.document),
      focusSummaryEnd: () => {
        editor.focus();
        // The derived summary shows this block: the cursor stops where the collapsed view ends.
        const { source } = findSummarySource(editor.document);
        if (source) editor.setTextCursorPosition(source, 'end');
      },
      placeCursorAtPoint: (clientX, clientY) => {
        editor.focus();
        const at = editor.prosemirrorView.posAtCoords({ left: clientX, top: clientY });
        if (at) editor._tiptapEditor.commands.setTextSelection(at.pos);
      },
      toggleChecklist: (blockId) => {
        const block = editor.getBlock(blockId);
        if (block?.type !== 'checklistItem') return false;
        editor.updateBlock(block, { props: { checked: !block.props.checked } });
        return true;
      },
      syncToggles: () => {
        for (const button of containerRef.current?.querySelectorAll(toggleButtonSelector) ?? []) {
          const blockId = toggleBlockId(button);
          if (!blockId || (button.getAttribute('aria-expanded') === 'true') === isToggleStoredOpen(blockId)) continue;
          // BlockNote changes a toggle's state only in its arrow's click handler. The event does not bubble.
          button.dispatchEvent(new MouseEvent('click'));
        }
      },
      commit,
      addFiles,
      discardPendingWrite,
      hasUploads: () => uploadsStore(editor).state.uploading.size > 0,
      uploadsSettled: () => {
        const store = uploadsStore(editor);
        if (!store.state.uploading.size) return undefined;
        return new Promise<void>((resolve) => {
          const unsubscribe = store.subscribe(({ currentVal }) => {
            if (currentVal.uploading.size) return;
            unsubscribe();
            resolve();
          });
        });
      },
    }),
    [editor, commit, addFiles],
  );

  // Runs after the change subscription: an edit the parent makes on ready counts as a user change.
  const notifyEditorReady = useEffectEvent(() => onEditorReady?.());
  useEffect(() => {
    notifyEditorReady();
  }, [editor]);

  const handleBlur = useSmartBlur({ editor, containerRef, onBlur });

  const handleFocus = () => {
    hasFocusedRef.current = true;
    onFocus?.();
  };

  const handleClick: MouseEventHandler = (event) => {
    // The arrow's own handler stored the toggle's state before this runs; static renders follow that state.
    if (event.target instanceof Element && event.target.closest(toggleButtonSelector)) notifyToggleStates();
    if (!files?.opensPreview) return;

    // While editing, only a direct hit on the media opens the carousel; read-only also opens wrapped file blocks.
    const blockId = findClickedMediaBlockId(event.target, { includeWrapped: !editable });
    if (!blockId) return;

    event.preventDefault();
    void openAttachment(editor, blockId, containerRef);
  };

  const editorElement = (
    <BlockNoteView
      {...{ id, editor, editable, autoFocus }}
      theme={mode}
      ref={containerRef}
      className={cn(dense && 'bn-dense', titlePlaceholder && 'bn-title-placeholder', className)}
      // The block-0 title placeholder rides a CSS var: BlockNote's own placeholders are per block type (styles.css)
      {...(titlePlaceholder && { style: { '--bn-title-placeholder': JSON.stringify(titlePlaceholder) } })}
      shadCNComponents={shadCNComponents}
      sideMenu={false}
      slashMenu={false}
      formattingToolbar={false}
      emojiPicker={false}
      filePanel={false}
      onFocus={handleFocus}
      onClick={handleClick}
      onKeyDown={(event) => handleEditorKeys(event, { editor, onEscape, onCmdEnter, commit })}
      onBlur={handleBlur}
      {...(commitOnEveryChange && { onChange })}
    >
      {slashMenu && <CustomSlashMenu editor={editor} allowedTypes={allowedBlockTypes} headingLevels={headingLevels} />}

      {!isMobile && formattingToolbar && <CustomFormattingToolbar />}

      {sideMenu && <CustomSideMenu editor={editor} allowedTypes={allowedBlockTypes} headingLevels={headingLevels} />}

      <MentionMenu members={members} editor={editor} />

      <FileGroupFooters editor={editor} canAdd={editable && !!upload} zipName={files?.zipName} documentKey={files?.documentKey} />

      <EmojiPickerController triggerCharacter=":" minQueryLength={1} />

      <EditorFilePanel media={uploadingMedia} />
    </BlockNoteView>
  );

  return (
    <>
      {editable && showFillStatus && <DocumentFillStatus editor={editor} />}
      {editorElement}
    </>
  );
}

interface EditorOptionsInput
  extends Required<Pick<BlockNoteProps, 'defaultValue' | 'autoFocus' | 'trailingBlock' | 'headingLevels'>>,
    Pick<BlockNoteProps, 'collaboration' | 'extensions' | 'ariaLabel'> {
  dictionary: Dictionary;
  getFiles: () => DocumentFiles | undefined;
  getMedia: () => AttachmentMedia | undefined;
  getLinkCardOrgContext: () => QueryOrgContext | undefined;
}

/**
 * BlockNote reads its creation options once, when it creates the editor. A value an extension reads when an event comes
 * is therefore a getter, and a value a block renders goes into a store: `editorPropsStore(editor)` for the component's props,
 * an extension's own, or `uploadsStore(editor)` for upload state that outlives this editor. A function value that changes
 * per render, as an upload's `persist` does, stays a getter.
 */
const editorOptions = ({
  defaultValue,
  collaboration,
  autoFocus,
  trailingBlock,
  headingLevels,
  extensions,
  ariaLabel,
  dictionary,
  getFiles,
  getMedia,
  getLinkCardOrgContext,
}: EditorOptionsInput) => {
  const options = {
    schema: customSchema,
    // Parsed at creation: the undo history starts clean
    initialContent: collaboration ? undefined : getParsedContent(defaultValue),
    // BlockNoteView's autoFocus prop only stamps a data attribute; focusing on mount is this creation option.
    autofocus: autoFocus,
    trailingBlock,
    dictionary,
    // Caller extensions come first: BlockNote keeps the first extension per key and drops later duplicates.
    extensions: [
      ...(extensions ?? []),
      checklistExtension(),
      headingLevelsExtension({ levels: headingLevels }),
      syntaxHighlighter,
      fileEntryExtension({ getMedia }),
      pastedMediaExtension({ getOrganizationId: () => getFiles()?.organizationId, getMedia }),
      pasteScrollExtension(),
      undoSelectionExtension(),
      documentGuardExtension(),
    ],
    pasteHandler: (context: PasteContext) =>
      pasteByKind(context, { media: getMedia(), linkCardOrgContext: getLinkCardOrgContext(), maxLines: pastedTextMaxLines }),
    dropCursor: { hooks: { computeDropPosition: fileGroupDropPosition } },
    // Tiptap's mark paste rules are looser than Markdown (`a * b * c` loses its stars); only its link rule stays.
    _tiptapOptions: { enablePasteRules: ['link'] },
    // The org context is the fallback for a reference whose attachment is not cached.
    resolveFileUrl: (ref: string) => {
      const files = getFiles();
      return resolveBlockNoteFileRef(ref, { tenantId: files?.tenantId, organizationId: files?.organizationId });
    },
    ...(ariaLabel && { domAttributes: { editor: { 'aria-label': ariaLabel } } }),
  };
  return collaboration ? withCollaboration({ ...options, collaboration }) : options;
};

const fillTexts: Record<DocumentFill, TKey> = {
  'nearly-full': 'c:description_nearly_full.text',
  full: 'c:description_full_status.text',
};

function DocumentFillStatus({ editor }: { editor: CustomBlockNoteEditor }) {
  const { t } = useTranslation();
  const fill = useExtensionState(documentGuardExtension, { editor, selector: (state) => state.fill });
  return fill ? <EditorStatus text={t(fillTexts[fill])} /> : null;
}
