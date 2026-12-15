// review:unreviewed

import { type DescriptionBlock, mediaBlockTypes, parseBlocks } from 'shared/documents/text-from-block';
import { isRecord } from 'shared/utils/as-record';

const cellHasContent = (cell: unknown) => isRecord(cell) && Array.isArray(cell.content) && cell.content.length > 0;

/** True for a block that holds text, a file, a link or table text, itself or at any depth below it. */
const blockHasContent = ({ content, type, props, children }: DescriptionBlock): boolean => {
  if (Array.isArray(content) ? content.length > 0 : content?.rows.some((row) => row.cells.some(cellHasContent))) return true;
  if ((mediaBlockTypes.has(type) || type === 'linkCard') && props?.url) return true;
  return children?.some(blockHasContent) ?? false;
};

export const blocknoteHasContent = (strBlocks: string): boolean => {
  // A node that is no block throws in the walk: it holds no content.
  try {
    return parseBlocks(strBlocks)?.some(blockHasContent) ?? false;
  } catch {
    return false;
  }
};
