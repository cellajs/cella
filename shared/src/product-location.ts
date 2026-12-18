// review:unreviewed

import { hierarchy } from '../config/hierarchy-config.ts';
import type { ChannelEntityType, ProductEntityType } from '../types.ts';
import { productBindingOf } from './permissions/bound-rows.ts';

/** Where a product row sits: what the app needs to open the row's page. */
export interface ProductRowLocation {
  tenantId: string;
  organizationId: string;
  /** The row's home channel: its deepest ancestor that is set. */
  channelType: ChannelEntityType;
  channelId: string;
  productType: ProductEntityType;
  subjectId: string;
  /** The row whose page shows the subject: the host of a bound row, else the row itself. */
  threadId: string;
}

/**
 * The location of a product row, the same for the API's answer and for a row the client holds.
 * @throws Error for a row without an ancestor id, which a product row with its organization never is.
 */
export const productLocationOf = (
  productType: ProductEntityType,
  row: Record<string, unknown> & { id: string; tenantId: string; organizationId: string },
): ProductRowLocation => {
  const [home] = hierarchy.resolveNonNullAncestors(productType, row);
  if (!home) throw new Error(`productLocationOf: ${productType} row carries no ancestor id`);
  const binding = productBindingOf(productType);
  const hostId = binding ? row[binding.column] : undefined;
  return {
    tenantId: row.tenantId,
    organizationId: row.organizationId,
    channelType: home.type,
    channelId: home.id,
    productType,
    subjectId: row.id,
    threadId: typeof hostId === 'string' ? hostId : row.id,
  };
};
