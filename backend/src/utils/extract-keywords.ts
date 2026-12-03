import { getTextFromBlock, parseBlocks } from 'shared/documents/text-from-block';
import { maxLength } from '#/db/utils/constraints';

/** Lowercased, deduplicated words, hyphen and apostrophe forms beside the stripped one, cut at a word to fit the `keywords` column. */
export const extractKeywords = (...inputs: (string | null | undefined)[]): string => {
  const combined = inputs.filter(Boolean).join(' ');

  const regex = /[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)?/gu;

  const words = new Set<string>();
  const variants = new Set<string>();
  const matches = combined.match(regex) || [];

  for (const match of matches) {
    const lowerWord = match.toLowerCase();
    const cleanedWord = lowerWord.replace(/[^\p{L}\p{N}]/gu, '');
    words.add(cleanedWord);
    if (cleanedWord !== lowerWord) {
      words.add(lowerWord);
      variants.add(lowerWord);
    }
  }

  // The column is as long as a description, and both forms of a hyphenated word can outgrow the text.
  const keywords = Array.from(words).join(' ');
  if (keywords.length <= maxLength.html) return keywords;

  // Variants are cut first: only a query typed with the hyphen or apostrophe needs one. Then the last words of the text.
  const kept: string[] = [];
  let length = -1;
  for (const word of [...Array.from(words).filter((word) => !variants.has(word)), ...variants]) {
    if (length + 1 + word.length > maxLength.html) break;
    kept.push(word);
    length += 1 + word.length;
  }
  return kept.join(' ');
};

/** The keywords of a stored BlockNote document (blocks as a JSON string) and of `extras`; a body that is no block document adds none. */
export const extractKeywordsFromBlocks = (blocksJson: string, ...extras: (string | null | undefined)[]): string => {
  return extractKeywords((parseBlocks(blocksJson) ?? []).map(getTextFromBlock).join(' ').trim(), ...extras);
};
