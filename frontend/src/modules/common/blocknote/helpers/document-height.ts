// review:unreviewed

import { blockTableRows } from 'shared/documents/text-from-block';

// The dense static render, measured on feed cards: text metrics in em of the document's font size, the rest in px.
const lineEm = 1.32;
const singleLineEm = 1.486;
const glyphEm = 0.512;
const headingLineEm = 1.634;
const headingGlyphEm = 0.66;
const checkboxLineEm = 1.714;
const codePaddingEm = 2.514;
const blockPadding = 6;
const headingPadding = 21;
const codeLineHeight = 20.8;
const codeGlyphWidth = 8.4;
const indent = 24;
const captionHeight = 24.5;
const audioHeight = 54;
const fileHeight = 30;
const tableRowHeight = 36;
/** Height per width of a video, or of an image stored without its intrinsic size. */
const unknownMediaRatio = 9 / 16;

const listTypes = new Set(['bulletListItem', 'numberedListItem', 'toggleListItem']);
const checkTypes = new Set(['checkListItem', 'checklistItem']);

/**
 * The height a stored block document renders at a width and font size, from its blocks alone: text by its length,
 * media by the intrinsic size an image block stores. Known before the document renders; 0 for anything but a block list.
 */
export const estimateDocumentHeight = (blocks: unknown, width: number, fontSize: number): number =>
  Array.isArray(blocks) ? blocks.reduce<number>((sum, block) => sum + blockHeight(block, width, fontSize), 0) : 0;

/** A stored block: client input, so any field may be missing or of another type. */
interface StoredBlock {
  type?: unknown;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: unknown;
}

function blockHeight(block: unknown, width: number, em: number): number {
  if (!block || typeof block !== 'object') return 0;
  const { type, props, content, children } = block as StoredBlock;
  const text = Array.isArray(content) ? content.map(inlineText).join('') : '';

  let own: number;
  if (type === 'image') {
    const intrinsicWidth = numberProp(props, 'width');
    const intrinsicHeight = numberProp(props, 'height');
    own = mediaHeight(props, width, intrinsicWidth && intrinsicHeight ? intrinsicHeight / intrinsicWidth : unknownMediaRatio);
  } else if (type === 'video') own = mediaHeight(props, width, unknownMediaRatio);
  else if (type === 'audio') own = audioHeight + blockPadding;
  else if (type === 'file') own = fileHeight + blockPadding;
  else if (type === 'codeBlock') own = lineCount(text, width, codeGlyphWidth) * codeLineHeight + codePaddingEm * em + blockPadding;
  else if (type === 'heading') own = lineCount(text, width, headingGlyphEm * em) * headingLineEm * em + headingPadding;
  else if (type === 'blockTable') {
    // A cell holds blocks: a row is as tall as its tallest cell at its share of the width.
    const rowHeights = blockTableRows(content).map((cells) =>
      Math.max(tableRowHeight, ...cells.map((blocks) => blocks.reduce<number>((sum, cell) => sum + blockHeight(cell, width / cells.length, em), 0))),
    );
    own =
      Math.max(
        tableRowHeight,
        rowHeights.reduce((sum, row) => sum + row, 0),
      ) + blockPadding;
  } else {
    const textWidth = listTypes.has(type as string) || checkTypes.has(type as string) ? width - indent : width;
    const minimum = (checkTypes.has(type as string) ? checkboxLineEm : singleLineEm) * em;
    own = Math.max(minimum, lineCount(text, textWidth, glyphEm * em) * lineEm * em) + blockPadding;
  }

  const nested = Array.isArray(children) ? children.reduce<number>((sum, child) => sum + blockHeight(child, width - indent, em), 0) : 0;
  return own + nested;
}

function inlineText(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const inline = item as { type?: unknown; text?: unknown; content?: unknown; props?: { name?: unknown } };
  if (typeof inline.text === 'string') return inline.text;
  if (inline.type === 'mention') return typeof inline.props?.name === 'string' ? `@${inline.props.name}` : '';
  return Array.isArray(inline.content) ? inline.content.map(inlineText).join('') : '';
}

function numberProp(props: StoredBlock['props'], key: string) {
  const value = props?.[key];
  return typeof value === 'number' && value > 0 ? value : 0;
}

function mediaHeight(props: StoredBlock['props'], width: number, ratio: number) {
  const previewWidth = numberProp(props, 'previewWidth');
  const shownWidth = previewWidth ? Math.min(previewWidth, width) : width;
  const caption = typeof props?.caption === 'string' && props.caption ? captionHeight : 0;
  return shownWidth * ratio + caption + blockPadding;
}

/** Line boxes of wrapped text: each hard break starts a line, each line holds what fits of the average glyph. */
function lineCount(text: string, width: number, glyph: number) {
  const perLine = Math.max(1, Math.floor(width / glyph));
  return text.split('\n').reduce((count, part) => count + Math.max(1, Math.ceil(part.length / perLine)), 0);
}
