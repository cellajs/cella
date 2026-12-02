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
import { findSummarySource } from 'shared/utils/derive-description-core';
import { maxFilesPerUpload } from 'shared/utils/upload-visibility';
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

/** Yjs connection and cursor identity; passing this bundle switches the editor into collaborative mode. */
export interface CollaborationBundle {
  /** BlockNote reads only the Awareness of a provider: the connection's own, which outlives a switch of transport. */
  provider: { awareness: Awareness };
  fragment: XmlFragment;
  user: { name: string; color: string };
  /** Holds the document for an upload into these blocks: its end writes the file in once this editor is gone. */
  holdDocument?: (blockIds: string[]) => DocumentHold | null;
  /** True while presence reaches this editor: only then does a file block nobody claims show as an upload that did not finish. */
  presenceLive?: boolean;
}

/** Imperative handle for driving a warm/live editor instance from a parent (collaborative or standalone). */
export interface BlockNoteContentApi {
  /** The live document serialized to the stored blocks string (JSON.stringify(editor.document)). */
  getContent: () => string;
  /** Focus and place the cursor at the end of the summary block: the first non-checklist text block. */
  focusSummaryEnd: () => void;
  /** Place the text cursor at viewport coordinates; relies on layout parity with the static view. */
  placeCursorAtPoint: (clientX: number, clientY: number) => void;
  /** Toggle a checklist item's `checked` prop by its checkboxId. Returns false if not found. */
  toggleChecklist: (checkboxId: string) => boolean;
  /** Opens or closes each toggle block to its stored state, which a static render may have changed since the editor drew it. */
  syncToggles: () => void;
  /** Commit the document as blur does: a cache patch while collaborative, a write for a standalone editor once changed. */
  commit: () => void;
  /**
   * Opens the upload dialog for new files, for a form's own "Add files" control. They go where the cursor is, or at the
   * end of a document the person has not been in. Does nothing in an editor without uploads.
   */
  addFiles: () => void;
  /** Resolves once no file of this editor is uploading, undefined while none is: what holds the document waits for it. */
  uploadsSettled: () => Promise<void> | undefined;
  /** Drops a write that waits for a pause in the typing, for a host that resets its form and remounts the editor: unmounted, it would write the old document back. */
  discardPendingWrite: () => void;
}

type BlockNoteProps = CommonBlockNoteProps & {
  updateData: (strBlocks: string) => void;
  autoFocus?: boolean;
  /** When true, fire `updateData` on every change (form-binding mode). Default: only on blur/Escape/Cmd+Enter. */
  commitOnEveryChange?: boolean;
  collaboration?: CollaborationBundle;
  contentApiRef?: RefObject<BlockNoteContentApi | null>;
  /** Fires once per editor instance, after it is created and mounted. */
  onEditorReady?: () => void;
};

const blockTypes = Object.keys(customSchema.blockSpecs) as CustomBlockTypes[];

// A write while a paste waits for its upload puts the paste's fallback in (`settledDocument`), tens of ms: it waits for a pause in the typing, at most `maxWaitMs`.
const settleDelays = { pauseMs: 400, maxWaitMs: 3000 };

const userDictionary = (): Dictionary => {
  const user = userStore.getState().user;
  if (!user) return { ...blocknoteLocales.en };

  // Not `in`: with one app language it narrows the fallback branch to never
  const locale = Object.hasOwn(blocknoteLocales, user.languageCode) ? blocknoteLocales[user.languageCode] : blocknoteLocales.en;

  return { ...locale };
};

/** BlockNote's texts, with the media a dialog takes several of at once named in the plural: their slash items and an empty block's button. */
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

  // Without an upload the menus offer no media blocks: BlockNote's own panel only embeds a URL, which the media grammar refuses.
  const upload = appConfig.has.uploads ? media?.upload : undefined;
  const uploadingMedia: UploadingMedia | undefined = media && upload ? { ...media, upload } : undefined;
  // A boolean, not `upload`: a host builds its media anew per render, and a new object would rebuild the menus' items.
  const canUpload = !!upload;
  const allowedBlockTypes = blockTypes.filter((type) =>
    isMediaBlockType(type)
      ? canUpload && !excludeMediaBlockTypes?.includes(type)
      : (type !== 'linkCard' || appConfig.has.linkCards) && !excludeBlockTypes?.includes(type),
  );

  // A pasted or dropped file, and long pasted content, become attachment rows; a mode without rows leaves files to the dialog.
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
    // Created once with the editor, and a host's `persist` changes between renders: media and the limit are read per paste.
    pasteHandler: (context: PasteContext) => pasteByKind(context, getAttachmentMedia(), getPastedTextMaxLines()),
    dropCursor: { hooks: { computeDropPosition: fileGroupDropPosition } },
    // Tiptap's mark paste rules read pasted text looser than Markdown does (`a * b * c` loses its stars); its link rule stays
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
        // First, as in BlockNote's unmount: a React block the change adds renders in a microtask, never by flushSync in a commit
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

  // Where a file whose row is not cached is signed, as `resolveFileUrl` resolves a reference
  const mediaTenantId = media?.tenantId;
  const mediaOrganizationId = media?.organizationId;
  useEffect(() => {
    editor
      .getExtension(fileGroupExtension)
      ?.store.setState((state) => ({ ...state, media: { tenantId: mediaTenantId, organizationId: mediaOrganizationId }, showsAllTiles: editable }));
  }, [editor, mediaTenantId, mediaOrganizationId, editable]);

  const checkUntrustedMedia = useUntrustedMediaWarning({ organizationId: media?.organizationId }, collaborative);

  // Escape and blur both commit, so the same document is offered twice; the second call is skipped.
  const lastCommittedRef = useRef<string | null>(null);

  // A collaborative document is stored from Yjs, which holds the uploading block; a standalone one stores what this hands out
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

  // A layout cleanup writes while the editor is still mounted; on a hidden page the write goes ahead of the form's own flush, also after the editor remounted
  useLayoutEffect(() => writePending, [writePending]);
  useEffect(() => (commitOnEveryChange ? onPageHide(writePending, { first: true }) : undefined), [commitOnEveryChange, writePending]);

  // A user change since mount: an untouched standalone editor never writes back a stale or merely re-serialized document.
  const touchedRef = useRef(false);
  useEffect(
    () =>
      editor.onChange(() => {
        touchedRef.current = true;
      }, false),
    [editor],
  );

  // An empty collaborative editor may not have synced yet, so it is never written; a touched standalone one writes even when emptied.
  const commitDocument = () => {
    if (collaborative ? editor.isEmpty : !touchedRef.current) return;
    writeNow(editor);
  };

  const handleKeyDown = useEditorKeyboard({ editor, onEscape, onCmdEnter, commit: commitDocument });

  // A host dismissed by an outside press (a sheet) unmounts the editor while it has focus, so no blur fires: the cleanup commits.
  const commit = useLatestCallback(commitDocument);
  useEffect(() => {
    if (!editable || commitOnEveryChange) return;
    return () => {
      if (touchedRef.current) commit();
    };
  }, [editable, commitOnEveryChange, commit]);

  // Whether the person has been in the document: its cursor then says where new files go.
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
        // The block the derived summary shows, so the cursor stops where the collapsed view ends.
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
          // BlockNote keeps a toggle's state in its arrow's click handler, the one way to change it. The event does not bubble.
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

  // It runs after the change subscription, so an edit the parent makes on ready (a queued checklist toggle) counts as a user change.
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
    // The arrow's own handler has stored the toggle's state by now; static renders of the document follow it.
    if (event.target instanceof Element && event.target.closest(toggleButtonSelector)) notifyToggleStates();
    if (!clickOpensPreview) return;

    // While editing only a direct hit on the media element opens the carousel; read-only also opens wrapped file blocks.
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

/** The panel a media block opens: the upload dialog while the editor uploads, else none. */
function EditorFilePanel({ media }: { media?: UploadingMedia }) {
  // Set only when an ancestor hoists the upload dialog outside this (possibly remounting) editor.
  const uploadHost = useUploadHost();

  if (!media) return null;
  // The host renders the dialog outside this subtree; the bridge only relays panel state to it.
  if (uploadHost) return <FilePanelBridge host={uploadHost} />;
  return (
    <>
      <FilePanelController filePanel={({ blockId }) => <InlineUppyFilePanel media={media} target={{ blockId, adds: false }} />} />
      <InlineAddFilesPanel media={media} />
    </>
  );
}
