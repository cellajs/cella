// review:unreviewed

import { QueryClient } from '@tanstack/react-query';
import { wideHierarchy } from 'shared/testing/wide-fixture';

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });

/** Channel types only: enrichment reads no others. */
export function mockGetRegisteredEntityTypes(): string[] {
  return [...wideHierarchy.channelTypes];
}

export function makeInfiniteData(items: { id: string; slug?: string; organizationId?: string }[]) {
  return { pages: [{ results: items, totalSize: items.length }], pageParams: [undefined] };
}

/** The deep-path import stays unmocked under `vi.mock('shared')`: traversal runs the real class. */
export const mockHierarchy = wideHierarchy;

export const mockAppConfig = {
  channelEntityTypes: [...wideHierarchy.channelTypes] as string[],
  entityIdColumnKeys: wideHierarchy.idColumnKeys as Record<string, string>,
};
