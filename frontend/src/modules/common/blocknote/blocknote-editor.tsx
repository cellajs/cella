import '@blocknote/shadcn/style.css';
import '~/modules/common/blocknote/styles.css';

import type { Dictionary } from '@blocknote/core';
import * as blocknoteLocales from '@blocknote/core/locales';
import { withCollaboration } from '@blocknote/core/yjs';
import { EmojiPickerController, FilePanelController, useCreateBlockNote, useExtensionState } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import i18n from 'i18next';
import {
  type CSSProperties,
  type MouseEventHandler,
  type RefObject,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { findSummarySource } from 'shared/documents/derive-description-core';
import { maxFilesPerUpload } from 'shared/upload-visibility';
import type { Awareness } from 'y-protocols/awareness';
import type { XmlFragment } from 'yjs';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import type { TKey } from '~/lib/i18n-locales';
import { resolveBlockNoteFileRef } from '~/modules/attachment/helpers/resolve-url';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { checkedExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import { headingLevelsExtension } from '~/modules/common/blocknote/custom-elements/heading-levels/heading-levels-extension';
import { linkCardPasteExtension } from '~/modules/common/blocknote/custom-elements/link-card/link-card-paste-extension';
import { fileGroupDropPosition, fileGroupExtension } from '~/modules/common/blocknote/custom-elements/media/file-group-extension';
import { FileGroupFooters } from '~/modules/common/blocknote/custom-elements/media/file-group-footer';
import {
  setAddAt,
  setPresenceLive,
  setUploadsDocument,
  uploadsStore,
  watchUploadsElsewhere,
} from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { MentionMenu } from '~/modules/common/blocknote/custom-elements/mention/mention-menu';
import { fileEntryExtension } from '~/modules/common/blocknote/custom-file-panel/file-entry-extension';
import { isAttachmentMedia, settledDocument, settleUploads, waitingFallbackIds } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { pastedMediaExtension } from '~/modules/common/blocknote/custom-file-panel/pasted-media-extension';
import { FilePanelBridge, useUploadHost } from '~/modules/common/blocknote/custom-file-panel/upload-host';
import { InlineAddFilesPanel, InlineUppyFilePanel, type UploadingMedia } from '~/modules/common/blocknote/custom-file-panel/uppy-upload-panel';
import { CustomFormattingToolbar } from '~/modules/common/blocknote/custom-formatting-toolbar/formatting-toolbar';
import { CustomSideMenu } from '~/modules/common/blocknote/custom-side-menu/side-menu';
import { CustomSlashMenu } from '~/modules/common/blocknote/custom-slash-menu/slash-menu';
import { type DocumentFill, documentGuardExtension } from '~/modules/common/blocknote/document-guard-extension';
import { EditorStatus } from '~/modules/common/blocknote/editor-status';
import { findClickedMediaBlockId, getParsedContent } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { pastedTextMaxLines as defaultPastedTextMaxLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { shadCNComponents } from '~/modules/common/blocknote/helpers/shad-cn';
import { isToggleStoredOpen, notifyToggleStates, toggleBlockId, toggleButtonSelector } from '~/modules/common/blocknote/helpers/toggle-state';
import { useEditorKeyboard } from '~/modules/common/blocknote/hooks/use-editor-keyboard';
import { useSmartBlur } from '~/modules/common/blocknote/hooks/use-smart-blur';
import { useUntrustedMediaWarning } from '~/modules/common/blocknote/hooks/use-untrusted-media-warning';
import { useYjsUndoManagerFix } from '~/modules/common/blocknote/hooks/use-yjs-undo-manager-fix';
import { type PasteContext, pasteByKind } from '~/modules/common/blocknote/paste-handler';
import { pasteScrollExtension } from '~/modules/common/blocknote/paste-scroll-extension';
import { syntaxHighlighter } from '~/modules/common/blocknote/syntax-highlighter';
import { type CommonBlockNoteProps, type CustomBlockNoteEditor, type CustomBlockTypes, isMediaBlockType } from '~/modules/common/blocknote/types';
import { undoSelectionExtension } from '~/modules/common/blocknote/undo-selection-extension';
import type { DocumentHold } from '~/modules/common/yjs/yjs-connections';
import { useUIStore } from '~/modules/ui/ui-store';
import { userStore } from '~/modules/user/user-store';
import { getRouter } from '~/routes/-router-instance';
import { cn } from '~/utils/cn';
import { onPageHide } from '~/utils/on-page-hide';

/** Yjs connection and cursor identity: an editor that gets this bundle is collaborative. */
export interface CollaborationBundle {
  /** BlockNote reads only a provider's awareness; pass the connection's, which outlives a switch of transport. */
  provider: { awareness: Awareness };
  fragment: XmlFragment;
  user: { name: string; color: string };
  /** Holds the document so an upload into these blocks can write its file in after this editor is gone. */
  holdDocument?: (blockIds: string[]) => DocumentHold | null;
  /** True while presence reaches this editor; only then does an unclaimed file block show as an unfinished upload. */
  presenceLive?: boolean;
}

export interface BlockNoteContentApi {
  /** The live document as the stored blocks JSON. */
  getContent: () => string;
  /** The summary block is the first non-checklist text block. */
  focusSummaryEnd: () => void;
  /** Relies on the editor laying out like the static view. */
  placeCursorAtPoint: (clientX: number, clientY: number) => void;
  /** False when no checklist item has this `checkboxId`. */
  toggleChecklist: (checkboxId: string) => boolean;
  /** Sets each toggle to its stored state, which a static render may have changed after the editor drew the toggle. */
  syncToggles: () => void;
  /** Commits the document like a blur: a cache patch while collaborative, a write for a changed standalone editor. */
  commit: () => void;
  /** Opens the upload dialog; files go at the cursor, or at the end when the document was never focused. */
  addFiles: () => void;
  /** Resolves once this editor's uploads end; undefined when none is running. */
  uploadsSettled: () => Promise<void> | undefined;
  /** Drops the write waiting for a typing pause: after a form reset, the unmount would write the old document back. */
  discardPendingWrite: () => void;
}

type BlockNoteProps = CommonBlockNoteProps & {
  updateData: (strBlocks: string) => void;
  autoFocus?: boolean;
  /** Calls `updateData` on every change; otherwise only on blur, Escape or Cmd+Enter. */
  commitOnEveryChange?: boolean;
  collaboration?: CollaborationBundle;
  contentApiRef?: RefObject<BlockNoteContentApi | null>;
  onEditorReady?: () => void;
};

const blockTypes = Object.keys(customSchema.blockSpecs) as CustomBlockTypes[];

// A write while a paste uploads takes tens of ms (`settledDocument`): such a write waits for a typing pause.
const settleDelays = { pauseMs: 400, maxWaitMs: 3000 };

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
  const plural = (type: 'file' | 'image' | 'video') => i18n.t(`c:${type}`, { count: maxFilesPerUpload });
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
  trailingBlock = true,
  clickOpensPreview,
  dense = false,
  headingLevels = [1, 2, 3],
  editable = true,
  autoFocus = false,
  sideMenu = true,
  slashMenu = true,
  formattingToolbar = true,
  excludeBlockTypes,
  excludeMediaBlockTypes,
  titlePlaceholder,
  ariaLabel,
  extensions,
  members,
  media,
  zipName,
  documentKey,
  pastedTextMaxLines = defaultPastedTextMaxLines,
  commitOnEveryChange = false,
  collaboration,
  contentApiRef,
  onEditorReady,
  fillStatus = true,
  updateData,
  onEscape,
  onCmdEnter,
  onFocus,
  onBeforeLoad,
}: BlockNoteProps) {
  const mode = useUIStore((state) => state.mode);
  const isMobile = useBreakpointBelow('sm');

  const collaborative = !!collaboration;
  const containerRef = useRef<HTMLDivElement>(null);

  // Without an upload, no media block is offered: BlockNote's panel only embeds a URL, which the media grammar refuses.
  const upload = appConfig.has.uploads ? media?.upload : undefined;
  const uploadingMedia: UploadingMedia | undefined = media && upload ? { ...media, upload } : undefined;
  // A boolean, not `upload`: a host builds its media anew per render, and a new object would rebuild the menus' items.
  const canUpload = !!upload;
  const allowedBlockTypes = blockTypes.filter((type) =>
    isMediaBlockType(type)
      ? canUpload && !excludeMediaBlockTypes?.includes(type)
      : (type !== 'linkCard' || appConfig.has.linkCards) && !excludeBlockTypes?.includes(type),
  );

  // Pasted or dropped files and long pastes become attachment rows; a mode without rows leaves files to the dialog.
  const getAttachmentMedia = useLatestCallback(() => (isAttachmentMedia(uploadingMedia) ? uploadingMedia : undefined));
  const getPastedTextMaxLines = useLatestCallback(() => pastedTextMaxLines);
  const getMediaOrganizationId = useLatestCallback(() => media?.organizationId);
  // The API reads a card in the document's organization, which only a document of a tenant has.
  const getLinkCardScope = useLatestCallback(() =>
    allowedBlockTypes.includes('linkCard') && media?.tenantId ? { tenantId: media.tenantId, organizationId: media.organizationId } : undefined,
  );

  // Parse initial content once at creation time so the undo history starts clean
  const initialContent = collaborative ? undefined : getParsedContent(defaultValue);

  const baseOptions = {
    schema: customSchema,
    initialContent,
    // BlockNoteView's autoFocus prop only stamps a data attribute; focusing on mount is this creation option.
    autofocus: autoFocus,
    trailingBlock,
    dictionary: getDictionary(isAttachmentMedia(uploadingMedia)),
    // Caller extensions come first: BlockNote keeps the first extension per key and drops later duplicates.
    extensions: [
      ...(extensions ?? []),
      checkedExtension(),
      headingLevelsExtension({ levels: headingLevels }),
      syntaxHighlighter,
      fileEntryExtension({ getMedia: getAttachmentMedia }),
      pastedMediaExtension({ getOrganizationId: getMediaOrganizationId, getMedia: getAttachmentMedia }),
      pasteScrollExtension(),
      undoSelectionExtension(),
      documentGuardExtension(),
      ...(appConfig.has.linkCards ? [linkCardPasteExtension({ getScope: getLinkCardScope })] : []),
    ],
    // Created once with the editor, but a host's `persist` changes per render: media and the limit are read per paste.
    pasteHandler: (context: PasteContext) => pasteByKind(context, getAttachmentMedia(), getPastedTextMaxLines()),
    dropCursor: { hooks: { computeDropPosition: fileGroupDropPosition } },
    // Tiptap's mark paste rules are looser than Markdown (`a * b * c` loses its stars); only its link rule stays.
    _tiptapOptions: { enablePasteRules: ['link'] },
    // The org context is the fallback for a reference whose attachment is not cached.
    resolveFileUrl: (ref: string) => resolveBlockNoteFileRef(ref, { tenantId: media?.tenantId, organizationId: media?.organizationId }),
    ...(ariaLabel && { domAttributes: { editor: { 'aria-label': ariaLabel } } }),
  };

  const editor = useCreateBlockNote(collaboration ? withCollaboration({ ...baseOptions, collaboration }) : baseOptions);

  useYjsUndoManagerFix(editor, collaborative);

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
  // A standalone document has no other writer
  const presenceLive = collaboration ? !!collaboration.presenceLive : true;
  useEffect(() => setPresenceLive(editor, presenceLive), [editor, presenceLive]);

  // The same context `resolveFileUrl` passes, for signing a file whose row is not cached
  const mediaTenantId = media?.tenantId;
  const mediaOrganizationId = media?.organizationId;
  useEffect(() => {
    editor
      .getExtension(fileGroupExtension)
      ?.store.setState((state) => ({ ...state, media: { tenantId: mediaTenantId, organizationId: mediaOrganizationId }, showsAllTiles: editable }));
  }, [editor, mediaTenantId, mediaOrganizationId, editable]);

  const checkUntrustedMedia = useUntrustedMediaWarning({ organizationId: media?.organizationId }, collaborative);

  // Escape and blur both commit the same document; the second call is skipped.
  const lastCommittedRef = useRef<string | null>(null);

  // Yjs stores a collaborative document with its uploading blocks; a standalone editor stores what `updateData` gets.
  const handleUpdateData = (editor: CustomBlockNoteEditor) => {
    // Before the skip: a failed paste puts in what a form's stored draft already held
    checkUntrustedMedia(editor.document);
    const strBlocks = JSON.stringify(collaborative ? editor.document : settledDocument(editor));
    if (strBlocks === defaultValue || strBlocks === lastCommittedRef.current) return;

    lastCommittedRef.current = strBlocks;
    updateData(strBlocks);
  };

  const pendingWriteRef = useRef<{ timer: ReturnType<typeof setTimeout>; since: number }>(undefined);
  const waitingRef = useRef('');

  const discardPendingWrite = () => {
    clearTimeout(pendingWriteRef.current?.timer);
    pendingWriteRef.current = undefined;
  };
  const writeNow = (editor: CustomBlockNoteEditor) => {
    discardPendingWrite();
    handleUpdateData(editor);
  };
  const writePending = useLatestCallback(() => {
    if (pendingWriteRef.current) writeNow(editor);
  });

  // A form's first change goes at once: it makes the form dirty, which its draft needs
  const handleChange = (editor: CustomBlockNoteEditor) => {
    const waiting = waitingFallbackIds(editor).join();
    const waitingChanged = waiting !== waitingRef.current;
    waitingRef.current = waiting;
    const since = pendingWriteRef.current?.since ?? Date.now();
    if (!waiting || waitingChanged || lastCommittedRef.current !== defaultValue || Date.now() - since >= settleDelays.maxWaitMs) {
      writeNow(editor);
      return;
    }
    clearTimeout(pendingWriteRef.current?.timer);
    pendingWriteRef.current = { since, timer: setTimeout(writePending, settleDelays.pauseMs) };
  };

  // A layout cleanup writes while the editor is mounted; on page hide this write goes ahead of the form's own flush
  useLayoutEffect(() => writePending, [writePending]);
  useEffect(() => (commitOnEveryChange ? onPageHide(writePending, { first: true }) : undefined), [commitOnEveryChange, writePending]);

  // Set by a user change: an untouched standalone editor never writes back a stale or re-serialized document.
  const touchedRef = useRef(false);
  useEffect(
    () =>
      editor.onChange(() => {
        touchedRef.current = true;
      }, false),
    [editor],
  );

  // Skips an empty collaborative editor, which may not have synced; a touched standalone one writes even when emptied.
  const commitDocument = () => {
    if (collaborative ? editor.isEmpty : !touchedRef.current) return;
    writeNow(editor);
  };

  const handleKeyDown = useEditorKeyboard({ editor, onEscape, onCmdEnter, commit: commitDocument });

  // A host closed by an outside press unmounts the focused editor without a blur: the cleanup commits.
  const commit = useLatestCallback(commitDocument);
  useEffect(() => {
    if (!editable || commitOnEveryChange) return;
    return () => {
      if (touchedRef.current) commit();
    };
  }, [editable, commitOnEveryChange, commit]);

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
        const at = editor.prosemirrorView?.posAtCoords({ left: clientX, top: clientY });
        if (at && typeof at.pos === 'number') editor._tiptapEditor.commands.setTextSelection(at.pos);
      },
      toggleChecklist: (checkboxId) => {
        let toggled = false;
        editor.forEachBlock((block) => {
          if (block.type !== 'checklistItem' || block.props.checkboxId !== checkboxId) return true;
          editor.updateBlock(block, { props: { checked: !block.props.checked } });
          toggled = true;
          return false;
        });
        return toggled;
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

  const notifyBeforeLoad = useEffectEvent(() => {
    if (touchedRef.current) onBeforeLoad?.(editor);
  });
  const hasOnBeforeLoad = !!onBeforeLoad;

  const handleBlur = useSmartBlur({
    editor,
    containerRef,
    onBlur: () => {
      if (!commitOnEveryChange) commitDocument();
      else writePending();
    },
  });

  const handleFocus = () => {
    hasFocusedRef.current = true;
    onFocus?.();
  };

  const handleClick: MouseEventHandler = (event) => {
    // The arrow's own handler stored the toggle's state before this runs; static renders follow that state.
    if (event.target instanceof Element && event.target.closest(toggleButtonSelector)) notifyToggleStates();
    if (!clickOpensPreview) return;

    // While editing, only a direct hit on the media opens the carousel; read-only also opens wrapped file blocks.
    const blockId = findClickedMediaBlockId(event.target, { includeWrapped: !editable });
    if (!blockId) return;

    event.preventDefault();
    openAttachment(editor, blockId, containerRef);
  };

  useEffect(() => {
    if (!hasOnBeforeLoad || !editable) return;
    return getRouter().subscribe('onBeforeLoad', () => notifyBeforeLoad());
  }, [hasOnBeforeLoad, editable]);

  const editorElement = (
    <BlockNoteView
      {...{ id, editor, editable, autoFocus }}
      theme={mode}
      ref={containerRef}
      className={cn(dense && 'bn-dense', titlePlaceholder && 'bn-title-placeholder', className)}
      // The block-0 title placeholder rides a CSS var: BlockNote's own placeholders are per block type (styles.css)
      {...(titlePlaceholder && { style: { '--bn-title-placeholder': JSON.stringify(titlePlaceholder) } as CSSProperties })}
      shadCNComponents={shadCNComponents}
      sideMenu={false}
      slashMenu={false}
      formattingToolbar={false}
      emojiPicker={false}
      filePanel={false}
      onFocus={handleFocus}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      {...(commitOnEveryChange && { onChange: handleChange })}
    >
      {slashMenu && <CustomSlashMenu editor={editor} allowedTypes={allowedBlockTypes} headingLevels={headingLevels} />}

      {!isMobile && formattingToolbar && <CustomFormattingToolbar />}

      {sideMenu && <CustomSideMenu editor={editor} allowedTypes={allowedBlockTypes} headingLevels={headingLevels} />}

      <MentionMenu members={members} editor={editor} />

      <FileGroupFooters editor={editor} canAdd={editable && !!upload} zipName={zipName} documentKey={documentKey} />

      <EmojiPickerController triggerCharacter=":" minQueryLength={1} />

      <EditorFilePanel media={uploadingMedia} />
    </BlockNoteView>
  );

  return (
    <>
      {editable && fillStatus && <DocumentFillStatus editor={editor} />}
      {editorElement}
    </>
  );
}

const fillTexts: Record<DocumentFill, TKey> = {
  'nearly-full': 'c:description_nearly_full.text',
  full: 'c:description_full_status.text',
};

function DocumentFillStatus({ editor }: { editor: CustomBlockNoteEditor }) {
  const { t } = useTranslation();
  const fill = useExtensionState(documentGuardExtension, { editor, selector: (state) => state.fill });
  return fill ? <EditorStatus text={t(fillTexts[fill])} /> : null;
}

function EditorFilePanel({ media }: { media?: UploadingMedia }) {
  // Set only when an ancestor hoists the upload dialog outside this (possibly remounting) editor.
  const uploadHost = useUploadHost();

  if (!media) return null;
  if (uploadHost) return <FilePanelBridge host={uploadHost} />;
  return (
    <>
      <FilePanelController filePanel={({ blockId }) => <InlineUppyFilePanel media={media} target={{ blockId, adds: false }} />} />
      <InlineAddFilesPanel media={media} />
    </>
  );
}
