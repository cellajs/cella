// review:unreviewed

import { diffTokens, type Hunk } from '../src/modules/page/inline-editor/diff-tokens.ts';

/** Lines, and within a table row its cells: the smallest pieces two writers may each change without a question. */
function splitTokens(text: string): string[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  return lines.flatMap((line) => (line.startsWith('|') ? (line.match(/(?:\\.|[^|\\])*\||(?:\\.|[^|\\])+$/gs) ?? [line]) : [line]));
}

interface Segment {
  /** Token range of the base. */
  from: number;
  to: number;
  mine: string;
  theirs: string;
  /** Whether my change is part of it. */
  isMine: boolean;
}

interface MergedText {
  text: string;
  /** The range that the lines or cells of `[start, end)` became, without those the other writer added right beside it. */
  rangeOf: (start: number, end: number) => [number, number];
}

interface Merge {
  /** Both changed the same lines or cells, or both inserted at one spot. */
  isConflict: boolean;
  /** Both sets of changes, with my text where they conflict. */
  mine: MergedText;
  /** Both sets of changes, with their text where they conflict. */
  theirs: MergedText;
}

const isInsertion = ({ from, to }: { from: number; to: number }) => from === to;

function applyHunks(base: string[], from: number, to: number, hunks: Hunk[]): string {
  const out: string[] = [];
  let at = from;
  for (const hunk of hunks) {
    out.push(...base.slice(at, hunk.from), ...hunk.tokens);
    at = hunk.to;
  }
  return [...out, ...base.slice(at, to)].join('');
}

/** Merges two edits of `base`: changes to different lines or table cells both stay. */
export function mergeTexts(base: string, mine: string, theirs: string): Merge {
  const tokens = splitTokens(base);
  const hunks = [
    ...diffTokens(tokens, splitTokens(mine)).map((hunk) => ({ ...hunk, isMine: true })),
    ...diffTokens(tokens, splitTokens(theirs)).map((hunk) => ({ ...hunk, isMine: false })),
  ].sort((a, b) => a.from - b.from || a.to - b.to);

  let isConflict = false;
  const segments: Segment[] = [];
  for (let i = 0; i < hunks.length; ) {
    const { from } = hunks[i];
    let { to } = hunks[i];
    let next = i + 1;
    // Changes that only touch stay apart, such as a new item below one the other writer changed.
    while (next < hunks.length && (hunks[next].from < to || (isInsertion({ from, to }) && isInsertion(hunks[next]) && hunks[next].from === to))) {
      to = Math.max(to, hunks[next].to);
      next++;
    }
    const cluster = hunks.slice(i, next);
    i = next;
    const mineHunks = cluster.filter((hunk) => hunk.isMine);
    const theirHunks = cluster.filter((hunk) => !hunk.isMine);
    const mineText = applyHunks(tokens, from, to, mineHunks);
    const theirText = applyHunks(tokens, from, to, theirHunks);
    const both = mineHunks.length > 0 && theirHunks.length > 0;
    if (both && mineText !== theirText) isConflict = true;
    segments.push({
      from,
      to,
      mine: mineHunks.length ? mineText : theirText,
      theirs: theirHunks.length ? theirText : mineText,
      isMine: mineHunks.length > 0,
    });
  }

  return { isConflict, mine: buildText(tokens, segments, 'mine'), theirs: buildText(tokens, segments, 'theirs') };
}

function buildText(tokens: string[], segments: Segment[], side: 'mine' | 'theirs'): MergedText {
  const offsets = [0];
  for (const token of tokens) offsets.push(offsets[offsets.length - 1] + token.length);

  let text = '';
  let at = 0;
  for (const segment of segments) {
    text += tokens.slice(at, segment.from).join('') + segment[side];
    at = segment.to;
  }
  text += tokens.slice(at).join('');

  /** Where a token edge of the base went; an edge inside a changed segment moves to that segment's edge. */
  const map = (offset: number, edge: 'start' | 'end') => {
    let shift = 0;
    for (const segment of segments) {
      const from = offsets[segment.from];
      const to = offsets[segment.to];
      // Text inserted right at the edge belongs to the range only when it is mine.
      const isBefore = from === to ? from < offset || (from === offset && (edge === 'end') === segment.isMine) : to <= offset;
      if (isBefore) shift += segment[side].length - (to - from);
      else if (from < offset) return from + shift + (edge === 'start' ? 0 : segment[side].length);
    }
    return offset + shift;
  };

  return {
    text,
    rangeOf: (start, end) => {
      const from = map(offsets.findLast((offset) => offset <= start) ?? 0, 'start');
      return [from, Math.max(from, map(offsets.find((offset) => offset >= end) ?? end, 'end'))];
    },
  };
}
