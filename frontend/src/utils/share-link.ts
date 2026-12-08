import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import { redirectedApexOrigin } from 'shared/apex-origin';
import { productLinkLetter } from 'shared/numbered-products';
import { asRecord } from 'shared/utils/as-record';
import { findInCache } from '~/query/basic/find-in-list-cache';

const frontendOrigin = new URL(appConfig.frontendUrl).origin;
// The bare domain is shorter to paste; the load balancer sends it on to the app host with the path kept.
const linkOrigin = redirectedApexOrigin(new URL(frontendOrigin).hostname, appConfig.domain) ?? frontendOrigin;

/** @public Link to a channel, or to its product numbered `number`; null for an unnumbered type. */
export function shareLink(code: string): string;
export function shareLink(code: string, product: { type: ProductEntityType; number: number }): string | null;
export function shareLink(code: string, product?: { type: ProductEntityType; number: number }) {
  if (!product) return `${linkOrigin}/${code}`;
  const letter = productLinkLetter(product.type);
  return letter ? `${linkOrigin}/${code}/${letter}${product.number}` : null;
}

/** @public Null while the row has no number, its home channel is not cached, or its type is not numbered. */
export const productShareLink = (type: ProductEntityType, row: { number: number | null; organizationId: string }): string | null => {
  if (!row.number) return null;
  const [home] = hierarchy.resolveNonNullAncestors(type, asRecord(row));
  const code = findInCache<{ id: string; code?: string }>(home?.type ?? 'organization', home?.id ?? row.organizationId)?.code;
  return code ? shareLink(code, { type, number: row.number }) : null;
};
