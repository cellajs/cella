// review:unreviewed

import type { DocBlock, SaveRequest, SaveResponse } from '../src/modules/page/inline-editor/doc-blocks.ts';
import { removedAnchors } from './docs-links.ts';
import { blockVersion, readBlocks, requireOnlyText, writeBlocks } from './docs-markdown.ts';
import { mergeTexts } from './docs-merge.ts';

/** Leaves the line end, the table pipe and the space around a block out of its range. */
function trimRange(source: string, [start, end]: [number, number], isCell: boolean): [number, number] {
  const text = source.slice(start, end);
  const inner = isCell ? text.replace(/\s*(?<!\\)\|\s*$/, '') : text;
  const from = start + (inner.length - inner.trimStart().length);
  return [from, from + inner.trim().length];
}

/**
 * Merges an edit made on `target.base` into the file's current text.
 * @param linksTo - where a heading of the file is linked from, by its anchor.
 * @returns the answer, and the text to write when it is `saved`.
 * @throws when Markdown cannot hold the edited text, alone or beside what changed in the file meanwhile.
 */
export function saveEdit(
  current: string,
  { target, content }: SaveRequest,
  linksTo: (anchor: string) => string[],
): { response: SaveResponse; next?: string } {
  const { file, base, start, end } = target;
  const { isConflict, mine, theirs } = mergeTexts(base, writeBlocks(file, base, start, end, content), current);

  if (!isConflict) {
    if (mine.text === current) return { response: { status: 'unchanged' } };
    const next = mine.text;
    if (current !== base) requireOnlyText(file, current, next);
    const brokenLinks = removedAnchors(current, next).flatMap(linksTo);
    return { response: { status: 'saved', version: blockVersion(file, next), brokenLinks }, next };
  }

  const isCell = content.some((block) => block.type === 'cell');
  const read = (source: string): DocBlock[] | null => (source.trim() || isCell ? readBlocks(file, source, isCell) : []);

  // The file as the other writer left it, and the same range once my changes are in it.
  const onDisk = mergeTexts(base, base, current).mine;
  const [from, to] = trimRange(current, onDisk.rangeOf(start, end), isCell);
  const [mineFrom, mineTo] = trimRange(mine.text, mine.rangeOf(start, end), isCell);
  const [theirsFrom, theirsTo] = trimRange(theirs.text, theirs.rangeOf(start, end), isCell);
  return {
    response: {
      status: 'conflict',
      target: { file, base: current, start: from, end: to },
      mine: read(mine.text.slice(mineFrom, mineTo)) ?? content,
      theirs: { source: current.slice(from, to), blocks: read(theirs.text.slice(theirsFrom, theirsTo)) },
    },
  };
}

/**
 * Puts back what the save that turned `previous` into `next` replaced, and keeps every later change elsewhere in the file.
 * @throws when the same text changed after the save.
 */
export function undoEdit(current: string, previous: string, next: string): string {
  const { isConflict, mine } = mergeTexts(next, previous, current);
  if (isConflict) throw new Error('This text changed after your save. Nothing is undone.');
  return mine.text;
}
