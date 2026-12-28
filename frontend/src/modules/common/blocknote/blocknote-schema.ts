// review:unreviewed

import { BlockNoteSchema, createCodeBlockSpec } from '@blocknote/core';
import { blockTable } from '@blocknote/core/blocks/block-table';
import { type CustomBlockType, codeBlockConfig } from 'shared/documents/blocknote-schema-configs';
import { checklistItemBlock } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';
import { linkCardBlock } from '~/modules/common/blocknote/custom-elements/link-card/link-card-block';
import { mediaBlocks } from '~/modules/common/blocknote/custom-elements/media/media-blocks';
import { mentionInlineContent } from '~/modules/common/blocknote/custom-elements/mention/mention-inline-content';
import { notifyBlock } from '~/modules/common/blocknote/custom-elements/notify/notify-block';
import { supportedLanguage } from '~/modules/common/blocknote/helpers/code-language';

/** A parsed fence stores the language as written (`ts`, `JS`): highlighting asks for the `supportedLanguages` key. */
const withKeyHighlight = (spec: ReturnType<typeof createCodeBlockSpec>) => {
  const highlight: NonNullable<typeof spec.implementation.meta>['highlight'] = (block) => supportedLanguage(block.props.language);
  return { ...spec, implementation: { ...spec.implementation, meta: { ...spec.implementation.meta, highlight } } };
};

/** Built from the shared configs the Yjs relay's schema uses, for Y.Doc round-tripping. */
export const editorBlockNoteSchema = BlockNoteSchema.create()
  // A table cell holds blocks; pasted colors could render invisible against the app theme
  .except({ blockSpecs: ['table'], styleSpecs: ['textColor', 'backgroundColor'] })
  .extend({
    blockSpecs: {
      audio: mediaBlocks.audio(),
      file: mediaBlocks.file(),
      image: mediaBlocks.image(),
      video: mediaBlocks.video(),
      checklistItem: checklistItemBlock(),
      notify: notifyBlock(),
      linkCard: linkCardBlock(),
      codeBlock: withKeyHighlight(createCodeBlockSpec(codeBlockConfig)),
      blockTable,
    } satisfies Record<CustomBlockType, unknown>,
    inlineContentSpecs: { mention: mentionInlineContent },
  });
