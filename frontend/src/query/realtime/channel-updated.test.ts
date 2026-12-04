import { type QueryKey, QueryObserver } from '@tanstack/react-query';
import type { StreamSignal } from 'sdk';
import type { ChannelEntityType } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

// The app's config with a project below the organization, as an app that has channels below it declares.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: roles.all })
    .build();
  return {
    ...actual,
    appConfig: { ...actual.appConfig, channelEntityTypes: hierarchy.channelTypes, entityIdColumnKeys: hierarchy.idColumnKeys },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
  };
});

// The catchup's read of the memberships is the network's.
vi.mock('~/query/realtime/membership-ops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/realtime/membership-ops')>()),
  fetchMemberships: vi.fn(),
}));
vi.mock('~/query/basic/org-tenant-ids', () => ({ getTenantIdForOrg: () => 'tenant-1', getRouteOrganizationId: () => 'org-1' }));
vi.mock('~/query/realtime/sync-priority', () => ({ getSyncTier: () => ({ min: 0, max: 0 }), isViewingChannel: () => true }));
vi.mock('~/modules/seen/query', () => ({ invalidateUnseenCounts: vi.fn() }));
vi.mock('~/query/offline/hlc', () => ({ sourceId: 'test-source' }));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));

stubLocalStorage();

const { createEntityKeys } = await import('~/query/basic/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/basic/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { processStreamCatchup } = await import('~/query/realtime/catchup-processor');
const { handleStreamSignal } = await import('~/query/realtime/signal-handlers');
const { syncStore } = await import('~/query/realtime/sync-store');
// The module registers the handlers of the channel signals.
await import('~/modules/entities/entities-module');

// The synthetic type exists only in this file's shared mock, hence the cast.
const projectKeys = createEntityKeys<Record<string, never>>('project' as ChannelEntityType);
const organizationKeys = createEntityKeys<Record<string, never>>('organization');
registerEntityQueryKeys('project' as ChannelEntityType, projectKeys);
registerEntityQueryKeys('organization', organizationKeys);

const projectList = projectKeys.list.org('org-1');
const organizationList = organizationKeys.list.base;

const unsubscribes: (() => void)[] = [];

/** A list mounted, as on screen, once its first read landed: a refetch then sends a request of its own. */
const observeList = async (queryKey: QueryKey) => {
  const listFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
  unsubscribes.push(new QueryObserver(queryClient, { queryKey, queryFn: listFetch, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {}));
  await vi.waitFor(() => expect(queryClient.getQueryData(queryKey)).toBeDefined());
  return listFetch;
};

/** A live `channel.updated` of org-1 that names `subjectId`. */
const updated = (subjectId: string, version: number, spreadWindow?: number): StreamSignal => ({
  type: 'channel.updated',
  organizationId: 'org-1',
  subjectId,
  version,
  ...(spreadWindow !== undefined && { spreadWindow }),
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => syncStore.getState().markCaughtUp());

afterEach(() => {
  for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  queryClient.clear();
  syncStore.getState().reset();
});

describe('channel.updated', () => {
  it('refetches the channel lists on screen at catchup when this client missed a version, as one whose stream was down during an archive', async () => {
    const projects = await observeList(projectList);
    const organizations = await observeList(organizationList);
    syncStore.getState().setSignalVersion('org-1', 'channel.updated', 3);

    await processStreamCatchup({ organizations: { 'org-1': { signals: { 'channel.updated': 4 } } }, views: [], generation: 1 });

    // The version tells that something in the organization changed, not what: the organization lists refetch too.
    await vi.waitFor(() => {
      expect(projects).toHaveBeenCalledTimes(2);
      expect(organizations).toHaveBeenCalledTimes(2);
    });
  });

  it('refetches a list on screen once for a burst of signals, as an archive with the channels inside sends one for each', async () => {
    const projects = await observeList(projectList);
    const organizations = await observeList(organizationList);

    for (const [index, subjectId] of ['p1', 'p2', 'p3'].entries()) handleStreamSignal(updated(subjectId, index + 1));

    await vi.waitFor(() => expect(projects).toHaveBeenCalledTimes(2));
    await pause(200);
    expect(projects).toHaveBeenCalledTimes(2);
    // A channel below the organization leaves the organization lists alone.
    expect(organizations).toHaveBeenCalledOnce();
  });

  it("refetches the organization list on screen at this client's slot in the window its own update carries, past the burst wait", async () => {
    const organizations = await observeList(organizationList);

    handleStreamSignal(updated('org-1', 1, 1_000));

    // The test client's slot in a window of 1 s lies past the burst wait.
    await pause(300);
    expect(organizations).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(organizations).toHaveBeenCalledTimes(2), { timeout: 1_000 });
  });
});
