// review:unreviewed

import { redirect } from '@tanstack/react-router';
import { locateLink } from 'sdk';
import { appConfig } from 'shared';
import { type ProductRowLocation, productLocationOf } from 'shared/product-location';
import type { ProductLocation } from '~/lib/entity-modules';
import { getProductRoute } from '~/modules/entities/channel-route';
import { getMenuData } from '~/modules/navigation/menu-sheet/helpers/get-menu-data';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { localUserStorageReady } from '~/query/local-user-storage';

/** Forwards to the page of `location`, in place of the history entry of the link that named it. */
export async function redirectToLocation(location: ProductLocation): Promise<never> {
  // `getProductRoute` needs the menu's lists cached: a restored cache holds them, a fresh device loads them here.
  await localUserStorageReady();
  await getMenuData();
  const route = getProductRoute(location);
  // `route.to` is a literal route template: the link's ids fill only its params.
  throw redirect({ to: route.to, params: route.params, search: route.search, ...(route.hash && { hash: route.hash }), replace: true }); // nosec
}

type LinkedRow = Record<string, unknown> & { id: string; tenantId: string; organizationId: string; linkCode: string };

/** The location of the cached row that holds `code`; a row made on this device holds no code until the server answers. */
const findCachedLocation = (code: string): ProductRowLocation | undefined => {
  for (const productType of appConfig.productEntityTypes) {
    const row = findInCache<LinkedRow>(productType, (item) => item.linkCode === code);
    if (row) return productLocationOf(productType, row);
  }
  return undefined;
};

/** Opens the row of a link code from a cached list, which needs no network, or else asks the API where it sits. */
export async function linkCodeBeforeLoad(code: string): Promise<never> {
  await localUserStorageReady();
  return redirectToLocation(findCachedLocation(code) ?? (await locateLink({ path: { code } })));
}
