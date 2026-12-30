// review:unreviewed

import i18n from 'i18next';
import { deriveDescription } from 'shared/documents/derive-description-core';
import { titleMaxLength } from 'shared/documents/document-limits';
import { type DescriptionBlock, inlineTextFromBlock, parseBlocks, titleFromDocument } from 'shared/documents/text-from-block';
import type { z } from 'zod';

/** A document of one heading, its title. Block 0 holds the title by convention only; frontend and backend read it with `titleFromDocument`. */
export const titleDocument = (level: 1 | 2 | 3, title = '') =>
  JSON.stringify([{ type: 'heading', props: { level }, content: title ? [{ type: 'text', text: title, styles: {} }] : [], children: [] }]);

/** The title, and as body the blocks nested in the title block and those below it, without the blank lines at the end. A block 0 without inline content, such as an image, is body. */
export function splitTitleBlocks(blocks: DescriptionBlock[]): { name: string; body: DescriptionBlock[] } {
  const [first, ...rest] = blocks;
  const body = Array.isArray(first?.content) ? [...(first.children ?? []), ...rest] : blocks;
  return { name: inlineTextFromBlock(first), body: withoutBlankEnd(body) };
}

const withoutBlankEnd = (blocks: DescriptionBlock[]) => blocks.slice(0, blocks.findLastIndex((block) => !isEmptyTextBlock(block)) + 1);

/** Only text blocks have a `content` array: a media block never counts as empty. */
const isEmptyTextBlock = (block: DescriptionBlock) => Array.isArray(block?.content) && !inlineTextFromBlock(block) && !block.children?.length;

/** A create form's document as its row stores it: without the blank lines at the end, and an empty title filled with the first line of text, unless that line is too long for a title. */
export function settleTitleDocument(strBlocks: string): string {
  const blocks = parseBlocks(strBlocks) ?? [];
  const { name, body } = splitTitleBlocks(blocks);
  if (name) return JSON.stringify([blocks[0], ...withoutBlankEnd(blocks.slice(1))]);

  const line = body.find((block) => inlineTextFromBlock(block));
  if (!line || inlineTextFromBlock(line).length > titleMaxLength) return strBlocks;
  // The line moves into the empty title line, or above a block 0 that is none; its nested blocks take its place
  const title = { ...(Array.isArray(blocks[0]?.content) ? blocks[0] : line), content: line.content, children: [] };
  return JSON.stringify([title, ...withoutBlankEnd(body.flatMap((block) => (block === line ? (line.children ?? []) : [block])))]);
}

/** What is wrong with a document's title, as the message its form field or card shows: missing, or too long for a name. */
export function titleError(strBlocks: string): string | undefined {
  const { length } = titleFromDocument(strBlocks);
  if (length === 0) return i18n.t('c:resource_required', { resource: i18n.t('c:title') });
  return length > titleMaxLength ? i18n.t('c:title_too_long.text', { current: length, max: titleMaxLength }) : undefined;
}

/** @public The document field of a create form: settled, then held to `titleError`. The row's `name` is `titleFromDocument` of the parsed value. */
export const titleDocumentSchema = (document: z.ZodString) =>
  document.transform(settleTitleDocument).superRefine((strBlocks, ctx) => {
    const message = titleError(strBlocks);
    if (message) ctx.addIssue({ code: 'custom', message });
  });

/** @public What a product stores from its title document, for `registerDescriptionColumns`. A document without a title keeps the stored name. */
export const titleDocumentColumns = {
  columns: ['name', 'attachments'],
  derive(description: string) {
    const { name, attachments } = deriveDescription(description);
    return name ? { name, attachments } : { attachments };
  },
};
