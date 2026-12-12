// review status:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  makeInfiniteData,
  mockAppConfig,
  mockGetRegisteredEntityTypes,
  mockHierarchy,
  queryClient,
} from '~/query/lists/tests/channel-enrichment-setup';

vi.mock('shared', () => ({
  appConfig: mockAppConfig,
  hierarchy: mockHierarchy,
  isChannel: mockHierarchy.isChannel,
  isProduct: mockHierarchy.isProduct,
}));
vi.mock('~/query/query-client', () => ({ queryClient }));
vi.mock('~/query/lists/entity-query-registry', () => ({ getRegisteredEntityTypes: mockGetRegisteredEntityTypes }));

const { initChannelEnrichment } = await import('~/query/lists/channel-enrichment');

describe('organization slug enrichment', () => {
  let unsubscribe: (() => void) | undefined;

  beforeEach(() => {
    queryClient.clear();
  });

  afterEach(() => {
    unsubscribe?.();
    queryClient.clear();
  });

  it("keeps a project's organization slug current, absent until a list holds the organization", () => {
    const organizationSlug = () => (queryClient.getQueryData(['project', 'list']) as any).pages[0].results[0].organizationSlug;
    unsubscribe = initChannelEnrichment();

    queryClient.setQueryData(['project', 'list'], makeInfiniteData([{ id: 'proj-1', slug: 'my-project', organizationId: 'org-1' }]));
    expect(organizationSlug()).toBeUndefined();

    queryClient.setQueryData(['organization', 'list'], makeInfiniteData([{ id: 'org-1', slug: 'acme-corp' }]));
    expect(organizationSlug()).toBe('acme-corp');

    queryClient.setQueryData(['organization', 'list'], makeInfiniteData([{ id: 'org-1', slug: 'acme' }]));
    expect(organizationSlug()).toBe('acme');
  });
});
