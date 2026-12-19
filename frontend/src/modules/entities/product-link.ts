// review:unreviewed

import { appConfig, type ProductEntityType } from 'shared';
import { productLocationOf } from 'shared/product-location';
import { productShortLink } from 'shared/product-short-link';
import { getProductRoute } from '~/modules/entities/channel-route';
import { getRouter } from '~/routes/-router-instance';

/** The fields of a product row its link is built from; `number` only on a numbered type. */
export type LinkedRow = Record<string, unknown> & { id: string; tenantId: string; organizationId: string; linkCode: string; number?: number };

/** The link a person copies for a product row: its short link, or its page's address for a row made on this device that waits for its link code. */
export const productLink = (productType: ProductEntityType, row: LinkedRow): string => {
  if (row.linkCode) return productShortLink(row.linkCode, productType, row.number);
  const { href } = getRouter().buildLocation(getProductRoute(productLocationOf(productType, row)));
  return new URL(href, appConfig.frontendUrl).href;
};
