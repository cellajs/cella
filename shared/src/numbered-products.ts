// review:reviewed by:flipvanhaaren (2026-12-27, 74723a0e)

import { hierarchy } from '../config/hierarchy-config.ts';
import type { ProductEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';

const linkLetters: Partial<Record<ProductEntityType, string>> = appConfig.numberedProducts;

/** The product types numbered per home channel, in the hierarchy's order. */
export const numberedProductTypes = hierarchy.productTypes.filter((type) => type in linkLetters);

/** The letter in a numbered product type's short links, `a` in `/{code}/a7`; undefined for a type without numbers. */
export const productLinkLetter = (type: ProductEntityType): string | undefined => linkLetters[type];

/** How a product's number reads (`A7`); null for 0, which an unnumbered row holds, or for a type without numbers. */
export const productRef = (type: ProductEntityType, number: number): string | null => {
  const letter = linkLetters[type];
  return letter && number > 0 ? `${letter.toUpperCase()}${number}` : null;
};

// Built once per type: a list's search reads it for every row and word
const refTerms: Partial<Record<ProductEntityType, RegExp>> = Object.fromEntries(
  Object.entries(linkLetters).map(([type, letter]) => [type, new RegExp(`^[${letter}#]([1-9]\\d*)$`)]),
);

/** Product number parsed from a folded search term (`a7` or `#7`), or null for any other term. */
export const productRefNumber = (type: ProductEntityType, term: string): number | null => {
  const match = refTerms[type]?.exec(term);
  return match ? Number(match[1]) : null;
};
