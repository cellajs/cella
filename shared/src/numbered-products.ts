import type { ProductEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';

const linkLetters: Partial<Record<ProductEntityType, string>> = appConfig.numberedProducts;

/** The product types numbered per home channel, in `productEntityTypes` order. */
export const numberedProductTypes = appConfig.productEntityTypes.filter((type) => type in linkLetters);

/** The letter a numbered product type's share links carry, `a` in `/{code}/a7`; undefined for a type without numbers. */
export const productLinkLetter = (type: ProductEntityType): string | undefined => linkLetters[type];

/** `A7`, how a product's number reads: its link letter upper-cased; null for 0, a row the insert has not numbered, or a type without numbers. */
export const productRef = (type: ProductEntityType, number: number): string | null => {
  const letter = linkLetters[type];
  return letter && number > 0 ? `${letter.toUpperCase()}${number}` : null;
};

// Built once per type: a list's search reads it for every row and word
const refTerms: Partial<Record<ProductEntityType, RegExp>> = Object.fromEntries(
  Object.entries(linkLetters).map(([type, letter]) => [type, new RegExp(`^[${letter}#]([1-9]\\d*)$`)]),
);

/** The number a folded search term names for the type: `a7`, or `#7` as a list's number column is headed; null for any other term. */
export const productRefNumber = (type: ProductEntityType, term: string): number | null => {
  const match = refTerms[type]?.exec(term);
  return match ? Number(match[1]) : null;
};
