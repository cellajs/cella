import { useQueries } from '@tanstack/react-query';
import type { Bundle } from 'sdk';
import { bundleRefreshOptions } from '~/modules/bundle/query';

/** Refreshes the bundles that are building while the caller is mounted: a fallback for a lost callback of the packer. */
export function useRefreshBuilding(bundles: readonly Pick<Bundle, 'id' | 'tenantId' | 'organizationId' | 'status'>[]) {
  useQueries({ queries: bundles.filter(({ status }) => status === 'building').map((bundle) => bundleRefreshOptions(bundle)) });
}
