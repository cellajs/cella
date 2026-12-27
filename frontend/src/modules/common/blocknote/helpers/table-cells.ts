// review:unreviewed

import type { CustomBlock, InsertedBlock, InsertedBlocks } from '~/modules/common/blocknote/types';

/** The blocks inside a block in document order: each block table cell's, then its children. */
export const editorInnerBlocks = (block: CustomBlock): CustomBlock[] =>
  block.type === 'blockTable'
    ? [...block.content.rows.flatMap(({ cells }) => cells.flatMap((cell) => cell.content)), ...block.children]
    : block.children;

/** A block table with each cell's blocks replaced by `map`'s; any other block as it is. */
export const withMappedCells = (block: InsertedBlock, map: (blocks: InsertedBlocks) => InsertedBlocks): InsertedBlock => {
  if (block.type !== 'blockTable' || !block.content) return block;
  const rows = block.content.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, content: map(cell.content ?? []) })) }));
  return { ...block, content: { ...block.content, rows } };
};
