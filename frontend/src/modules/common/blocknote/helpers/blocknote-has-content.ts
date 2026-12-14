// review:unreviewed

import { getParsedContent } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { type CustomBlock, isMediaBlock } from '~/modules/common/blocknote/types';

/** True for a block that holds text, a file, a link or table text, itself or at any depth below it. */
const blockHasContent = (block: CustomBlock): boolean => {
  const { content, type, children } = block;
  if (Array.isArray(content) && content.length > 0) return true;
  if (
    type === 'table' &&
    content?.rows?.some((row) => row.cells.some((cell) => 'content' in cell && Array.isArray(cell.content) && cell.content.length > 0))
  )
    return true;
  if ((isMediaBlock(block) || block.type === 'linkCard') && block.props.url) return true;
  return children?.some(blockHasContent) ?? false;
};

export const blocknoteHasContent = (strBlocks: string): boolean => {
  // A node that is no block throws in the walk: it holds no content.
  try {
    return getParsedContent(strBlocks)?.some(blockHasContent) ?? false;
  } catch {
    return false;
  }
};
