// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { maxLength } from '#/db/utils/constraints';
import { extractKeywords } from './extract-keywords';

/** Each unique `ab-cd` word keeps a stripped and a hyphen form: the keywords outgrow the text. */
const hyphenated = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const word = i.toString(36).padStart(4, '0');
    return `${word.slice(0, 2)}-${word.slice(2)}`;
  }).join(' ');

describe('extractKeywords', () => {
  it('lowercases and deduplicates words', () => {
    expect(extractKeywords('Retro retro Planning')).toBe('retro planning');
  });

  it('keeps hyphen and apostrophe forms next to the stripped word', () => {
    expect(extractKeywords("Check-in with O'Neil")).toBe("checkin check-in with oneil o'neil");
  });

  it('keeps letters with accents', () => {
    expect(extractKeywords('Patiënt dossier: Renée, één café')).toBe('patiënt dossier renée één café');
  });

  it('joins several inputs and skips empty ones', () => {
    expect(extractKeywords('one', null, undefined, 'two')).toBe('one two');
  });

  it('must not outgrow the column for text under it: whole words only, every plain word kept before a hyphen form', () => {
    const text = hyphenated(95_000);
    expect(text.length).toBeLessThan(maxLength.html);

    const keywords = extractKeywords(text);
    expect(keywords.length).toBeLessThanOrEqual(maxLength.html);
    const words = keywords.split(' ');
    const plain = words.filter((word) => !word.includes('-'));
    expect(plain).toHaveLength(95_000);
    expect(words.slice(0, plain.length)).toEqual(plain);
    // The hyphen forms that fit follow in document order, each whole.
    expect(words.slice(plain.length)).toEqual(text.split(' ').slice(0, words.length - plain.length));
  });
});
