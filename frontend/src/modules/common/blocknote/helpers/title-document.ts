// review:unreviewed

import { type DescriptionBlock, inlineTextFromBlock, parseBlocks } from 'shared/documents/text-from-block';

/** Heading level of a title document's block 0. */
type TitleLevel = 1 | 2 | 3;

/** @public Matches `maxLength.field` in backend/src/db/utils/constraints.ts, the name column's limit. */
export const titleMaxLength = 255;

/** Only text blocks have a `content` array: a media block never counts as empty. */
const isEmptyTextBlock = (block: DescriptionBlock): boolean => Array.isArray(block.content) && !inlineTextFromBlock(block) && !block.children?.length;

/** Block 0 holds the title by convention only; frontend and backend read it with `titleFromDocument`. */
const titleBlock = (name: string, level: TitleLevel) => ({
  type: 'heading',
  props: { level },
  content: name ? [{ type: 'text', text: name, styles: {} }] : [],
});

export const emptyTitleDocument = (level: TitleLevel = 1) => JSON.stringify([titleBlock('', level)]);

/** @public */
export const seededTitleDocument = (name: string, level: TitleLevel = 1) => JSON.stringify([titleBlock(name, level)]);

/** @public A block 0 without inline content, e.g. an image moved to the top, holds no title and stays in the body. */
export const splitTitleBlocks = (blocks: DescriptionBlock[]): { name: string; body: DescriptionBlock[] } => {
  const [first, ...rest] = blocks;
  const body = first && !Array.isArray(first.content) ? [first, ...rest] : rest;
  while (body.length && isEmptyTextBlock(body[body.length - 1])) body.pop();
  return { name: inlineTextFromBlock(first), body };
};

/** @public Keeps block 0 even when empty: an untitled entity still needs a title block to edit into. */
export const trimTitleDocument = (strBlocks: string): string => {
  const blocks = parseBlocks(strBlocks);
  if (!blocks) throw new Error('A title document is a JSON array of blocks');
  const [first, ...rest] = blocks;
  while (rest.length && isEmptyTextBlock(rest[rest.length - 1])) rest.pop();
  return JSON.stringify([first, ...rest]);
};

export const titleDocumentHasBody = (strBlocks: string): boolean => splitTitleBlocks(parseBlocks(strBlocks) ?? []).body.length > 0;
