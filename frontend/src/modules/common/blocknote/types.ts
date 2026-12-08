import type { BlockNoteEditor, ExtensionFactoryInstance, HeadingOptions } from '@blocknote/core';
import type { DefaultSuggestionItem } from '@blocknote/core/extensions';
import type { Attachment } from 'sdk';
import type { UploadTemplateId } from 'shared';
import { type MediaBlockType, mediaBlockTypes } from 'shared/documents/text-from-block';
import type { customSchema } from '~/modules/common/blocknote/blocknote-schema';
import type { Member } from '~/modules/memberships/types';

export type CustomBlockNoteEditor = typeof customSchema.BlockNoteEditor;
export type CustomBlock = typeof customSchema.Block;

/** Editor for block spec code, where `CustomBlockNoteEditor` would make `customSchema` reference itself (TS2502). */
// biome-ignore lint/suspicious/noExplicitAny: schema-agnostic editor type
export type AnyBlockNoteEditor = BlockNoteEditor<any, any, any>;

/** Blocks for any editor to insert; a parsed block carries an id of its own. */
export type InsertedBlocks = Parameters<AnyBlockNoteEditor['insertBlocks']>[0];
export type InsertedBlock = InsertedBlocks[number];

export type CustomBlockTypes = CustomBlock['type'];
export type CustomBlockMediaTypes = Extract<CustomBlockTypes, MediaBlockType>;

export const isMediaBlockType = (type: CustomBlockTypes): type is CustomBlockMediaTypes => mediaBlockTypes.has(type);

export const isMediaBlock = (block: CustomBlock): block is Extract<CustomBlock, { type: CustomBlockMediaTypes }> => mediaBlockTypes.has(block.type);

export type SlashItemKeys = DefaultSuggestionItem['key'] | 'notify' | 'checklistItem';

/** How an upload is referenced: by attachment id, or by cloud key when its upload template stores publicly. */
export type BlockNoteMediaMode = 'public-no-attachment' | 'public-attachment' | 'private-attachment';

/** `public-no-attachment` uploads through its own public template, and the block keeps the stored key. */
export type MediaUpload =
  | { mediaMode: 'public-no-attachment'; templateId: UploadTemplateId }
  | {
      mediaMode: 'public-attachment' | 'private-attachment';
      /** Creates the rows of the uploaded files. The editor awaits it before a block names a row. */
      persist: (attachments: Attachment[]) => void | Promise<void>;
      /** Opens the entity whose description this is. */
      openEntity?: () => void;
    };

export type EditorMedia = {
  /** Storage prefix of the document's media: its organization id, or `systemUploadPrefix` for a system document. */
  organizationId: string;
  /** Resolves private files; an attachment upload mode needs it. */
  tenantId?: string;
  /** Enables the upload dialog, paste and drop of files; without it the menus offer no media blocks. */
  upload?: MediaUpload;
};

export type CommonBlockNoteProps = {
  id: string;
  /** The stored blocks, as a JSON string. */
  defaultValue?: string;
  /** Default true; false shows the document read-only. */
  editable?: boolean;
  className?: string;
  /** Default 1 to 3; a heading made at another level moves to the nearest allowed one. */
  headingLevels?: NonNullable<HeadingOptions['defaultLevel']>[];
  /** The block handle, to drag a block or open its move and type menu; default true. */
  sideMenu?: boolean;
  /** The `/` menu, default true. */
  slashMenu?: boolean;
  /** The selection toolbar, on desktop only; default true. */
  formattingToolbar?: boolean;
  /** Keeps an empty paragraph after the last block, default true. */
  trailingBlock?: boolean;
  /** A click on media opens the attachment carousel, default false. */
  clickOpensPreview?: boolean;
  /** Tighter line height (`bn-dense`), default false. */
  dense?: boolean;
  excludeBlockTypes?: Exclude<CustomBlockTypes, CustomBlockMediaTypes>[];
  excludeMediaBlockTypes?: CustomBlockMediaTypes[];
  /** Labels an empty heading in block 0, the title of a title document (helpers/title-document). */
  titlePlaceholder?: string;
  ariaLabel?: string;
  extensions?: ExtensionFactoryInstance[];
  /** The members the `@` menu offers; without any there is no `@` menu. */
  members?: Member[];
  media?: EditorMedia;
  /** A file group's download name, without `.zip`; when absent, the date names it. */
  zipName?: string;
  /** Separates two documents' file groups that start at the same block id; editor and read-only render share it. */
  documentKey?: string;
  /** Wrapped lines past which a paste becomes a file, in attachment modes only. Default `pastedTextMaxLines`. */
  pastedTextMaxLines?: number;
  onFocus?: () => void;
  /** Called on Escape, after the commit. */
  onEscape?: () => void;
  /** Called on Cmd/Ctrl+Enter, after the commit. */
  onCmdEnter?: () => void;
  /** Runs before a route loads if the user changed the document since the editor mounted. */
  onBeforeLoad?: (editor: CustomBlockNoteEditor) => void;
  /** Shows above an editable document that the description is nearly full or full. Default true. */
  fillStatus?: boolean;
};

export interface CustomBlockNoteMenuProps {
  editor: CustomBlockNoteEditor;
  allowedTypes: CustomBlockTypes[];
  headingLevels: NonNullable<CommonBlockNoteProps['headingLevels']>;
}

/** Heading level of a title document's block 0 (helpers/title-document). */
export type TitleLevel = 1 | 2 | 3;
