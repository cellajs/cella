// review:unreviewed

import type { ProductEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';
import { productLinkLetter } from './numbered-products.ts';

const frontendOrigin = new URL(appConfig.frontendUrl).origin;

/**
 * Row short link: the link code alone resolves the row; the optional `/{letter}{number}` tail is a human-readable label.
 * @param number - Row number in its home channel; 0 or absent when unnumbered.
 */
export const productShortLink = (code: string, entityType: ProductEntityType, number = 0): string => {
  const letter = productLinkLetter(entityType);
  return `${frontendOrigin}/${code}${letter && number > 0 ? `/${letter}${number}` : ''}`;
};

/**
 * The app page of a shared row's visitor view: the link code is in the fragment, which no `Referer` carries.
 * `share` cannot be a tenant id: a tenant id has six characters.
 */
export const sharedRowUrl = (tenantId: string, entityType: ProductEntityType, code: string): string =>
  `${frontendOrigin}/share/${tenantId}/${entityType}#code=${code}`;
