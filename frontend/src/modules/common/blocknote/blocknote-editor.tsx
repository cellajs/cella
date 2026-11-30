import '@blocknote/shadcn/style.css';
import '~/modules/common/blocknote/styles.css';

import { FilePanelExtension } from '@blocknote/core/extensions';
import * as blocknoteLocales from '@blocknote/core/locales';
import { withCollaboration } from '@blocknote/core/yjs';
import { EmojiPickerController, FilePanelController, useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { type CSSProperties, type MouseEventHandler, type RefObject, useEffect, useEffectEvent, useImperativeHandle, useRef } from 'react';
import { appConfig } from 'shared';
import { findSummarySource } from 'shared/utils/derive-description-core';
import type { Awareness } from 'y-protocols/awareness';
import type { XmlFragment } from 'yjs';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { resolveBlockNoteFileRef } from '~/modules/attachment/helpers/resolve-url';
import { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import { checkedExtension } from '~/modules/common/blocknote/custom-elements/checklist/checklist-extension';
import { headingLevelsExtension } from '~/modules/common/blocknote/custom-elements/heading-levels/heading-levels-extension';
import { linkCardPasteExtension } from '~/modules/common/blocknote/custom-elements/link-card/link-card-paste-extension';
import { flagBlocks } from '~/modules/common/blocknote/custom-elements/media/media-uploads-extension';
import { MentionMenu } from '~/modules/common/blocknote/custom-elements/mention/mention-menu';
import { fileEntryExtension } from '~/modules/common/blocknote/custom-file-panel/file-entry-extension';
import { isAttachmentMedia } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import { FilePanelBridge, useUploadHost } from '~/modules/common/blocknote/custom-file-panel/upload-host';
import { InlineUppyFilePanel, type UploadingMedia } from '~/modules/common/blocknote/custom-file-panel/uppy-upload-panel';
import { CustomFormattingToolbar } from '~/modules/common/blocknote/custom-formatting-toolbar/formatting-toolbar';
import { CustomSideMenu } from '~/modules/common/blocknote/custom-side-menu/side-menu';
import { CustomSlashMenu } from '~/modules/common/blocknote/custom-slash-menu/slash-menu';
import { findClickedMediaBlockId, getParsedContent } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { openAttachment } from '~/modules/common/blocknote/helpers/open-attachment';
import { pastedTextMaxLines as defaultPastedTextMaxLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { shadCNComponents } from '~/modules/common/blocknote/helpers/shad-cn';
import { useEditorKeyboard } from '~/modules/common/blocknote/hooks/use-editor-keyboard';
import { useSmartBlur } from '~/modules/common/blocknote/hooks/use-smart-blur';
import { useUntrustedMediaWarning } from '~/modules/common/blocknote/hooks/use-untrusted-media-warning';
import { useYjsUndoManagerFix } from '~/modules/common/blocknote/hooks/use-yjs-undo-manager-fix';
import { syntaxHighlighter } from '~/modules/common/blocknote/syntax-highlighter';
import { type CommonBlockNoteProps, type CustomBlockNoteEditor, type CustomBlockTypes, isMediaBlockType } from '~/modules/common/blocknote/types';
import { useUIStore } from '~/modules/ui/ui-store';
import { userStore } from '~/modules/user/user-store';
import { getRouter } from '~/routes/-router-instance';
import { cn } from '~/utils/cn';

/** Yjs connection and cursor identity; passing this bundle switches the editor into collaborative mode. */
export interface CollaborationBundle {
  /** BlockNote reads only the Awareness of a provider: the connection's own, which outlives a switch of transport. */
  provider: { awareness: Awareness };
  fragment: XmlFragment;
  user: { name: string; color: string };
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
  /** Commit the document as blur does: a cache patch while collaborative, a write for a standalone editor once changed. */
  commit: () => void;
  /**
   * Opens the upload dialog for new files, for a form's own "Add files" control. They go where the cursor is, or at the
   * end of a document the person has not been in. Does nothing in an editor without uploads.
   */
  addFiles: () => void;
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

const getDictionary = () => {
  const user = userStore.getState().user;
  if (!user) return { ...blocknoteLocales.en };

  // Not `in`: with one app language it narrows the fallback branch to never
  const locale = Object.hasOwn(blocknoteLocales, user.languageCode) ? blocknoteLocales[user.languageCode] : blocknoteLocales.en;

  return { ...locale };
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
  pastedTextMaxLines = defaultPastedTextMaxLines,
  commitOnEveryChange = false,
  collaboration,
  contentApiRef,
  onEditorReady,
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
  const allowedBlockTypes = blockTypes.filter((type) =>
    isMediaBlockType(type)
      ? !!upload && !excludeMediaBlockTypes?.includes(type)
      : (type !== 'linkCard' || appConfig.has.linkCards) && !excludeBlockTypes?.includes(type),
  );

  // A pasted or dropped file, and long pasted text, become attachment rows; a mode without rows leaves files to the dialog.
  const getAttachmentMedia = useLatestCallback(() => (isAttachmentMedia(uploadingMedia) ? uploadingMedia : undefined));
  const getPastedTextMaxLines = useLatestCallback(() => pastedTextMaxLines);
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
    dictionary: getDictionary(),
    // Caller extensions come first: BlockNote keeps the first extension per key and drops later duplicates.
    extensions: [
      ...(extensions ?? []),
      checkedExtension(),
      headingLevelsExtension({ levels: headingLevels }),
      syntaxHighlighter,
      fileEntryExtension({ getMedia: getAttachmentMedia, getMaxLines: getPastedTextMaxLines }),
      ...(appConfig.has.linkCards ? [linkCardPasteExtension({ getScope: getLinkCardScope })] : []),
    ],
    // The org context is the fallback for a reference whose attachment is not cached.
    resolveFileUrl: (ref: string) => resolveBlockNoteFileRef(ref, { tenantId: media?.tenantId, organizationId: media?.organizationId }),
    ...(ariaLabel && { domAttributes: { editor: { 'aria-label': ariaLabel } } }),
  };

  const editor = useCreateBlockNote(collaboration ? withCollaboration({ ...baseOptions, collaboration }) : baseOptions);

  useYjsUndoManagerFix(editor, collaborative);

  const checkUntrustedMedia = useUntrustedMediaWarning({ organizationId: media?.organizationId });

  // Escape and blur both commit, so the same document is offered twice; the second call is skipped.
  const lastCommittedRef = useRef<string | null>(null);

  const handleUpdateData = (editor: CustomBlockNoteEditor) => {
    const strBlocks = JSON.stringify(editor.document);
    if (strBlocks === defaultValue || strBlocks === lastCommittedRef.current) return;

    lastCommittedRef.current = strBlocks;
    checkUntrustedMedia(editor.document);
    updateData(strBlocks);
  };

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
    handleUpdateData(editor);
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
    const cursor = hasFocusedRef.current ? editor.getTextCursorPosition().block : editor.document[editor.document.length - 1];
    const isEmptyParagraph =
      cursor.type === 'paragraph' && Array.isArray(cursor.content) && cursor.content.length === 0 && cursor.children.length === 0;
    const [target] = isEmptyParagraph
      ? editor.replaceBlocks([cursor], [{ type: 'file' }]).insertedBlocks
      : editor.insertBlocks([{ type: 'file' }], cursor, 'after');
    flagBlocks(editor, 'added', [target.id], true);
    editor.getExtension(FilePanelExtension)?.showMenu(target.id);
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
      commit,
      addFiles,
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
    },
  });

  const handleFocus = () => {
    hasFocusedRef.current = true;
    onFocus?.();
  };

  const handleClick: MouseEventHandler = (event) => {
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

  return (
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
      {...(commitOnEveryChange && { onChange: handleUpdateData })}
    >
      {slashMenu && <CustomSlashMenu editor={editor} allowedTypes={allowedBlockTypes} headingLevels={headingLevels} />}

      {!isMobile && formattingToolbar && <CustomFormattingToolbar />}

      {sideMenu && <CustomSideMenu editor={editor} allowedTypes={allowedBlockTypes} headingLevels={headingLevels} />}

      <MentionMenu members={members} editor={editor} />

      <EmojiPickerController triggerCharacter=":" minQueryLength={1} />

      <EditorFilePanel media={uploadingMedia} />
    </BlockNoteView>
  );
}

/** The panel a media block opens: the upload dialog while the editor uploads, else none. */
function EditorFilePanel({ media }: { media?: UploadingMedia }) {
  // Set only when an ancestor hoists the upload dialog outside this (possibly remounting) editor.
  const uploadHost = useUploadHost();

  if (!media) return null;
  // The host renders the dialog outside this subtree; the bridge only relays panel state to it.
  if (uploadHost) return <FilePanelBridge host={uploadHost} />;
  return <FilePanelController filePanel={({ blockId }) => <InlineUppyFilePanel media={media} blockId={blockId} />} />;
}
