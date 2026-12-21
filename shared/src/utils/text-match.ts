// review:unreviewed

/** `[start, end)` in the original string's code units. */
export type MatchRange = [start: number, end: number];

const combiningMarks = /[\u0300-\u036f]/g;
const isCombiningMark = (code: number) => code >= 0x300 && code <= 0x36f;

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

/** Folds per code point, mapping each folded code unit to its original offset; an expansion repeats the offset. */
const foldWithOffsets = (text: string, fold: TextFold): { folded: string; offsets: number[] } => {
  let folded = '';
  const offsets: number[] = [];
  let index = 0;
  for (const char of text) {
    const piece = fold(char);
    for (let i = 0; i < piece.length; i++) offsets.push(index);
    folded += piece;
    index += char.length;
  }
  offsets.push(text.length);
  return { folded, offsets };
};

/** Every term's occurrences in `text` as merged ranges in reading order; the terms must be folded with `fold`. */
export const findMatchRanges = (text: string, terms: string[], fold: TextFold = foldText): MatchRange[] => {
  if (!text || !terms.length) return [];
  const { folded, offsets } = foldWithOffsets(text, fold);

  const found: MatchRange[] = [];
  for (const term of terms) {
    if (!term) continue;
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + 1)) {
      const start = offsets[at];
      const last = offsets[at + term.length - 1];
      let end = offsets[at + term.length];
      if (start === undefined || last === undefined || end === undefined) continue;
      // Past the last matched letter only its accents are painted, not a hyphen or apostrophe a list's fold drops
      const lastEnd = last + ((text.codePointAt(last) ?? 0) > 0xffff ? 2 : 1);
      if (end > lastEnd) {
        end = lastEnd;
        while (isCombiningMark(text.charCodeAt(end))) end++;
      }
      found.push([start, end]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: MatchRange[] = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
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
