// review status:unreviewed

import { useQueries } from '@tanstack/react-query';
import type { Bundle } from 'sdk';
import { bundleRefreshOptions } from '~/modules/bundle/query';

/** Refreshes building bundles while mounted: a fallback for a lost packer callback. */
export function useRefreshBuilding(bundles: readonly Pick<Bundle, 'id' | 'tenantId' | 'organizationId' | 'status'>[]) {
  useQueries({ queries: bundles.filter(({ status }) => status === 'building').map((bundle) => bundleRefreshOptions(bundle)) });
}
