import type { ProductEntityType } from '../types.ts';
import { redirectedApexOrigin } from './apex-origin.ts';
import { appConfig } from './config-builder/app-config.ts';
import { productLinkLetter } from './numbered-products.ts';

const frontendOrigin = new URL(appConfig.frontendUrl).origin;
// The bare domain is shorter to paste; the load balancer sends it on to the app host with the path kept.
const linkOrigin = redirectedApexOrigin(new URL(frontendOrigin).hostname, appConfig.domain) ?? frontendOrigin;

/**
 * The link a row's share code opens: `/{code}/{letter}{number}` for a numbered type, `/{code}` for another type or a row
 * not numbered yet. The tail names the row for a reader and grants nothing: the code alone opens it.
 * @param number - The row's number in its home channel; 0 or absent where it has none.
 */
export const productShareLink = (code: string, entityType: ProductEntityType, number = 0): string => {
  const letter = productLinkLetter(entityType);
  return `${linkOrigin}/${code}${letter && number > 0 ? `/${letter}${number}` : ''}`;
};

/**
 * The app page a share link sends a browser on to: the row's tenant and type in the path, its code in the fragment,
 * which no server receives and no `Referer` carries. `share` is no tenant id, which has six characters.
 */
export const sharedRowUrl = (tenantId: string, entityType: ProductEntityType, code: string): string =>
  `${frontendOrigin}/share/${tenantId}/${entityType}#code=${code}`;
