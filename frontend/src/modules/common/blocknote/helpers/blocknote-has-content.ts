// review:unreviewed

import { type DescriptionBlock, innerBlocks, mediaBlockTypes, parseBlocks } from 'shared/documents/text-from-block';

/** True for a block that holds text, a file or a link, itself or in a block below it or in its table cells. */
const blockHasContent = (block: DescriptionBlock): boolean => {
  const { content, type, props } = block;
  if (Array.isArray(content) && content.length > 0) return true;
  if ((mediaBlockTypes.has(type) || type === 'linkCard') && props?.url) return true;
  return innerBlocks(block).some(blockHasContent);
};

export const blocknoteHasContent = (strBlocks: string): boolean => {
  // A node that is no block throws in the walk: it holds no content.
  try {
    return parseBlocks(strBlocks)?.some(blockHasContent) ?? false;
  } catch {
    return false;
  }
};
