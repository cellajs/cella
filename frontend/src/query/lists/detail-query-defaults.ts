// review:unreviewed

import type { ProductEntityType } from 'shared';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { resolveQueryOrgTenantIds } from '~/query/lists/org-tenant-ids';
import { syncStaleTime } from '~/query/lists/sync-stale-state';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import type { QueryOrgContext } from '~/query/types';

/** A product's detail fetch, with the organization and tenant of its cached row or else of the page. */
export function setDetailQueryDefaults(entityType: ProductEntityType, fetchRow: (path: QueryOrgContext & { id: string }) => Promise<RowBase>): void {
  queryClient.setQueryDefaults(getEntityQueryKeys(entityType).detail.base, {
    staleTime: syncStaleTime,
    queryFn: ({ queryKey }) => {
      const id = queryKey[2];
      if (typeof id !== 'string') throw new Error(`A ${entityType} detail key holds no row id`);
      const cached = findInCache<RowBase & QueryOrgContext>(entityType, id);
      return fetchRow({ ...resolveQueryOrgTenantIds(cached, entityType), id });
    },
  });
}
