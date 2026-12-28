// review:unreviewed

import { hierarchy } from '../config/hierarchy-config.ts';
import type { ProductEntityType } from '../types.ts';
import type { ProductLocation } from './notification-link.ts';

/** What the app needs to open a product row's page; the channel is the row's home channel, its deepest ancestor that is set. */
export type ProductRowLocation = Required<ProductLocation>;

/**
 * Location of a product row, shared between API responses and client rows.
 * @throws Error for a row without an ancestor id.
 */
export const productLocationOf = (
  productType: ProductEntityType,
  row: Record<string, unknown> & { id: string; organizationId: string },
): ProductRowLocation => {
  const [home] = hierarchy.resolveNonNullAncestors(productType, row);
  if (!home) throw new Error(`productLocationOf: ${productType} row carries no ancestor id`);
  return {
    organizationId: row.organizationId,
    channelType: home.type,
    channelId: home.id,
    productType,
    subjectId: row.id,
    threadId: row.id,
  };
};
