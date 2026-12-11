// review status:unreviewed

import { BlockNoteSchema, createCodeBlockSpec, defaultStyleSpecs } from '@blocknote/core';
import { type CustomBlockType, codeBlockConfig } from 'shared/documents/blocknote-schema-configs';
import { checklistItemBlock } from '~/modules/common/blocknote/custom-elements/checklist/checklist-item-block';
import { linkCardBlock } from '~/modules/common/blocknote/custom-elements/link-card/link-card-block';
import { mediaBlocks } from '~/modules/common/blocknote/custom-elements/media/media-blocks';
import { mentionInlineContent } from '~/modules/common/blocknote/custom-elements/mention/mention-inline-content';
import { notifyBlock } from '~/modules/common/blocknote/custom-elements/notify/notify-block';
import { supportedLanguage } from '~/modules/common/blocknote/helpers/code-language';

// Drop color inline styles so pasted content cannot carry colors that render invisible against the app theme.
const { textColor: _textColor, backgroundColor: _backgroundColor, ...safeStyleSpecs } = defaultStyleSpecs;

/** BlockNote throws on a language outside `supportedLanguages`: this renders a supported one and keeps the prop. */
const withLanguageFallback = (spec: ReturnType<typeof createCodeBlockSpec>) => {
  type Render = NonNullable<typeof spec.implementation.render>;
  const baseRender = spec.implementation.render as (...args: Parameters<Render>) => ReturnType<Render>;
  const highlight: NonNullable<typeof spec.implementation.meta>['highlight'] = (block) => supportedLanguage(block.props.language);

  return {
    ...spec,
    implementation: {
      ...spec.implementation,
      meta: { ...spec.implementation.meta, highlight },
      render(this: unknown, block: Parameters<Render>[0], editor: Parameters<Render>[1]) {
        const rendered = baseRender.call(this, { ...block, props: { ...block.props, language: supportedLanguage(block.props.language) } }, editor);
        // prosemirror-view 1.43+ cancels each mousedown it sees, and BlockNote passes it those of a selectable block: the select would never open.
        rendered.dom.querySelector('select')?.addEventListener('mousedown', (event) => event.stopPropagation());
        return rendered;
      },
    },
  };
};

/** Built from the shared configs the Yjs relay's schema uses, for Y.Doc round-tripping. */
export const customSchema = BlockNoteSchema.create({ styleSpecs: safeStyleSpecs }).extend({
  blockSpecs: {
    audio: mediaBlocks.audio(),
    file: mediaBlocks.file(),
    image: mediaBlocks.image(),
    video: mediaBlocks.video(),
    checklistItem: checklistItemBlock(),
    notify: notifyBlock(),
    linkCard: linkCardBlock(),
    codeBlock: withLanguageFallback(createCodeBlockSpec(codeBlockConfig)),
  } satisfies Record<CustomBlockType, unknown>,
  inlineContentSpecs: { mention: mentionInlineContent },
});
