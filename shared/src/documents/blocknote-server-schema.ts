// review:unreviewed

import {
  BlockNoteSchema,
  type CustomInlineContentImplementation,
  createBlockSpec,
  createCodeBlockSpec,
  createInlineContentSpec,
  defaultBlockSpecs,
  type StyleSchema,
} from '@blocknote/core';
import { blockTable } from '@blocknote/core/blocks/block-table';
import {
  type CustomBlockType,
  checklistItemConfig,
  codeBlockConfig,
  linkCardConfig,
  mediaBlockConfigs,
  mentionConfig,
  notifyConfig,
} from './blocknote-schema-configs.ts';

type MentionImplementation = CustomInlineContentImplementation<typeof mentionConfig, StyleSchema>;
/** BlockNote's `HTMLElement` plus the two members used here, spelled out for packages compiled without the DOM lib. */
type RenderedDom = ReturnType<MentionImplementation['render']>['dom'] & {
  setAttribute: (name: string, value: string) => void;
  textContent: string | null;
};

interface ServerDocument {
  createElement: (tag: string) => RenderedDom;
}

/** `createBlockSpec` requires a render; renders run only on a conversion to HTML, never between blocks and a Y.Doc. */
const serverDocument = (): ServerDocument => {
  const { document } = globalThis as { document?: ServerDocument };
  if (!document) throw new Error('BlockNote server render needs a DOM document on globalThis');
  return document;
};

/** `contentDOM` keeps an inline-content block's text in server HTML. */
const renderInlineBlock = () => {
  const dom = serverDocument().createElement('div');
  return { dom, contentDOM: dom };
};

/** Matches the frontend's `data-mention-id` span, which mention derivation reads from HTML. */
const renderMention: MentionImplementation['render'] = (inlineContent) => {
  const dom = serverDocument().createElement('span');
  dom.setAttribute('data-mention-id', inlineContent.props.id);
  dom.textContent = `@ ${inlineContent.props.name}`;
  return { dom };
};

/** Mirrors the editor's schema (`blocknote-schema.ts`): Y.Doc round-trips need identical ProseMirror node specs. */
export const serverBlockNoteSchema = BlockNoteSchema.create()
  .except({ blockSpecs: ['table'] })
  .extend({
    blockSpecs: {
      audio: { ...defaultBlockSpecs.audio, config: mediaBlockConfigs.audio },
      file: { ...defaultBlockSpecs.file, config: mediaBlockConfigs.file },
      image: { ...defaultBlockSpecs.image, config: mediaBlockConfigs.image },
      video: { ...defaultBlockSpecs.video, config: mediaBlockConfigs.video },
      checklistItem: createBlockSpec(checklistItemConfig, { render: renderInlineBlock })(),
      notify: createBlockSpec(notifyConfig, { render: renderInlineBlock })(),
      linkCard: createBlockSpec(linkCardConfig, { render: () => ({ dom: serverDocument().createElement('div') }) })(),
      // No highlighter server-side: only the node spec matters.
      codeBlock: createCodeBlockSpec(codeBlockConfig),
      blockTable,
    } satisfies Record<CustomBlockType, unknown>,
    inlineContentSpecs: { mention: createInlineContentSpec(mentionConfig, { render: renderMention }) },
  });
