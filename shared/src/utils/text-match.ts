// review:reviewed

/** `[start, end)` in the original string's code units. */
export type MatchRange = [start: number, end: number];

const combiningMarks = /[\u0300-\u036f]/g;
const isCombiningMark = (char: string) => char >= '\u0300' && char <= '\u036f';

/** A text fold for matching; the painters apply it one code point at a time. */
export type TextFold = (text: string) => string;

/** Lowercase without accents, mirroring the SQL `fold_search`: a filter, a search and a highlight agree on a match. */
export const foldText = (text: string): string => text.toLowerCase().normalize('NFD').replace(combiningMarks, '');

/** Terms one query holds at most: each costs a comparison per searched column, in SQL and in the browser. */
const maxTerms = 10;

/** The folded terms of a query, the words between its spaces and commas: its first `maxTerms` distinct ones. */
export const parseTerms = (query: string | null | undefined): string[] =>
  [
    ...new Set(
      foldText(query ?? '')
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ].slice(0, maxTerms);

/** Whether the fields, folded by the caller with `foldText`, contain every term; an empty `terms` matches nothing. */
export const matchesTerms = (foldedFields: string[], terms: string[]): boolean =>
  terms.length > 0 && terms.every((term) => foldedFields.some((field) => field.includes(term)));

/** Folds per code point, mapping each folded code unit to the range in `text` it came from. */
const foldWithRanges = (text: string, fold: TextFold): { folded: string; ranges: MatchRange[] } => {
  let folded = '';
  const ranges: MatchRange[] = [];
  let start = 0;
  for (const char of text) {
    const end = start + char.length;
    const piece = fold(char);
    const previous = ranges.at(-1);
    // A dropped accent belongs to the letter before it, a hyphen or apostrophe a list's fold drops does not
    if (!piece && isCombiningMark(char) && previous?.[1] === start) previous[1] = end;
    const range: MatchRange = [start, end];
    for (let i = 0; i < piece.length; i++) ranges.push(range);
    folded += piece;
    start = end;
  }
  return { folded, ranges };
};

/** Every term's occurrences in `text` as merged ranges in reading order; the terms must be folded with `fold`. */
export const findMatchRanges = (text: string, terms: string[], fold: TextFold = foldText): MatchRange[] => {
  if (!text || !terms.length) return [];
  const { folded, ranges } = foldWithRanges(text, fold);

  const found: MatchRange[] = [];
  for (const term of terms) {
    if (!term) continue;
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + 1)) {
      const first = ranges[at];
      const last = ranges[at + term.length - 1];
      if (first && last) found.push([first[0], last[1]]);
    }
  }
  found.sort((a, b) => a[0] - b[0]);

  const merged: MatchRange[] = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
};

/** A window of about `length` characters around the first match, or the text's start when nothing matches. */
export const trimAroundMatch = (text: string, terms: string[], length = 120, fold: TextFold = foldText): string => {
  if (text.length <= length) return text;

  const first = findMatchRanges(text, terms, fold)[0];
  if (!first) return `${text.slice(0, length)}…`;

  const start = Math.max(0, Math.min(first[0] - Math.floor(length / 3), text.length - length));
  const end = Math.min(text.length, start + length);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
};
