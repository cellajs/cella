// review:unreviewed

import type { ChannelEntityType } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelRoute, ProductLocation } from '~/lib/entity-modules';
import { getProductRoute } from '~/modules/entities/channel-route';

const { getProductDeepLink, getChannelModule, getProductModule, findInCache } = vi.hoisted(() => ({
  getProductDeepLink: vi.fn((): { param?: string; hostParam?: string } => ({})),
  getChannelModule: vi.fn((): { productRoute?: (location: ProductLocation) => ChannelRoute | undefined } | undefined => undefined),
  getProductModule: vi.fn((): { pageRoute?: (location: ProductLocation) => ChannelRoute & { hash?: string } } | undefined => undefined),
  findInCache: vi.fn((): Record<string, unknown> | undefined => undefined),
}));

vi.mock('~/routes-config.app', () => ({
  channelRouteConfig: {
    organization: { path: '/$tenantId/$organizationSlug/organization' },
    project: { path: '/$tenantId/$organizationSlug/project/$slug' },
  },
}));
vi.mock('~/lib/entity-modules', () => ({ getProductDeepLink, getChannelModule, getProductModule }));
vi.mock('~/query/lists/find-in-list-cache', () => ({ findInCache }));

/** `ChannelEntityType` follows the app's hierarchy, which may lack the test's channel types. */
const channelType = (type: string) => type as ChannelEntityType;

const location = {
  tenantId: 'tenant1',
  organizationId: 'org-1',
  channelType: channelType('project'),
  channelId: 'project-1',
  productType: 'attachment' as const,
  subjectId: 'subject-1',
  contextId: 'host-1',
};

/** A project row as the enrichment leaves it in the list cache. */
const cachedProject = {
  id: 'project-1',
  entityType: 'project',
  slug: 'alpha',
  tenantId: 'tenant1',
  organizationId: 'org-1',
  organizationSlug: 'acme',
};

describe('getProductRoute', () => {
  beforeEach(() => {
    getProductDeepLink.mockReturnValue({});
    getChannelModule.mockReturnValue(undefined);
    getProductModule.mockReturnValue(undefined);
    findInCache.mockReturnValue(undefined);
  });

  it('opens the host at the context id', () => {
    getProductDeepLink.mockReturnValue({ hostParam: 'itemId' });
    expect(getProductRoute(location)?.search).toEqual({ itemId: 'host-1' });
  });

  it("opens a cached channel's own page by slug, the subject opened there", () => {
    findInCache.mockReturnValue(cachedProject);
    getProductDeepLink.mockReturnValue({ param: 'attachmentDialogId' });
    expect(getProductRoute(location)).toEqual({
      to: '/$tenantId/$organizationSlug/project/$slug',
      params: { tenantId: 'tenant1', organizationSlug: 'acme', slug: 'alpha' },
      search: { attachmentDialogId: 'subject-1' },
    });
    expect(findInCache).toHaveBeenCalledWith('project', 'project-1');
  });

  it("opens the page the channel's module names, its search kept beside the subject's", () => {
    const pageRoute = {
      to: '/$tenantId/$organizationSlug/organization',
      params: { tenantId: 'tenant1', organizationSlug: 'acme' },
      search: { projectSlug: 'alpha' },
    } satisfies ChannelRoute;
    getChannelModule.mockReturnValue({ productRoute: () => pageRoute });
    getProductDeepLink.mockReturnValue({ param: 'attachmentDialogId' });
    expect(getProductRoute(location)).toEqual({ ...pageRoute, search: { projectSlug: 'alpha', attachmentDialogId: 'subject-1' } });
    expect(getChannelModule).toHaveBeenCalledWith('project');
  });

  it("opens the product's own page before its channel's, with the section its hash names", () => {
    const ownPage = {
      to: '/$tenantId/$organizationSlug/organization/settings',
      params: { tenantId: 'tenant1', organizationSlug: 'acme' },
      search: {},
      hash: 'exports',
    } satisfies ChannelRoute & { hash: string };
    getProductModule.mockReturnValue({ pageRoute: () => ownPage });
    getChannelModule.mockReturnValue({ productRoute: () => ({ to: '/$tenantId/$organizationSlug/organization', params: {}, search: {} }) });
    expect(getProductRoute(location)).toEqual(ownPage);
    expect(getProductModule).toHaveBeenCalledWith('attachment');
  });
});
