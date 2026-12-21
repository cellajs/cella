// review:unreviewed

import { hierarchy } from '../config/hierarchy-config.ts';
import type { ChannelEntityType, ProductEntityType } from '../types.ts';

/** Where a product row sits: what the app needs to open the row's page. */
export interface ProductRowLocation {
  tenantId: string;
  organizationId: string;
  /** The row's home channel: its deepest ancestor that is set. */
  channelType: ChannelEntityType;
  channelId: string;
  productType: ProductEntityType;
  subjectId: string;
  /** Row whose page shows the subject: the subject itself, or the row a notification specifies as its thread. */
  threadId: string;
}

/**
 * Location of a product row, shared between API responses and client rows.
 * @throws Error for a row without an ancestor id.
 */
export const productLocationOf = (
  productType: ProductEntityType,
  row: Record<string, unknown> & { id: string; tenantId: string; organizationId: string },
): ProductRowLocation => {
  const [home] = hierarchy.resolveNonNullAncestors(productType, row);
  if (!home) throw new Error(`productLocationOf: ${productType} row carries no ancestor id`);
  return {
    tenantId: row.tenantId,
    organizationId: row.organizationId,
    channelType: home.type,
    channelId: home.id,
    productType,
    subjectId: row.id,
    threadId: row.id,
  };
};
