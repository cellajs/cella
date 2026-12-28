// review:unreviewed

import { type QueryKey, QueryObserver } from '@tanstack/react-query';
import type { StreamSignal } from 'sdk';
import type { ChannelEntityType } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member', 'participant'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: [roles.member] })
    .build();
  return {
    ...actual,
    appConfig: { ...actual.appConfig, channelEntityTypes: hierarchy.channelTypes, entityIdColumnKeys: hierarchy.idColumnKeys },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
  };
});

// The catchup reads the memberships from the network.
vi.mock('~/modules/me/memberships-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/me/memberships-cache')>()),
  refetchMemberships: vi.fn(async () => []),
}));
vi.mock('~/query/lists/route-organization', () => ({ getRouteOrganizationId: () => 'org-1' }));
vi.mock('~/query/sync/on-screen', () => ({ getSyncTier: () => ({ min: 0, max: 0 }), isPathOnScreen: () => true }));
// The slot follows an id drawn per page load, which at times falls within the burst wait.
vi.mock('~/query/sync/fetch-prioritizer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/sync/fetch-prioritizer')>()),
  spreadMoment: (_spreadKey: string, windowMs: number) => windowMs / 2,
}));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));

stubLocalStorage();

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { handleStreamCatchup } = await import('~/query/sync/catchup');
const { handleStreamSignal } = await import('~/query/sync/stream-signals');
const { resetSyncCheckpoint, setSignalCounter, syncStore } = await import('~/query/sync/sync-store');
// The module registers the handlers of the channel signals.
await import('~/modules/entities/entities-module');

// The synthetic type exists only in this file's shared mock, hence the cast.
const projectKeys = createEntityKeys<Record<string, never>>('project' as ChannelEntityType);
const organizationKeys = createEntityKeys<Record<string, never>>('organization');
registerEntityQueryKeys(projectKeys);
registerEntityQueryKeys(organizationKeys);

const projectList = projectKeys.list.org('org-1');
const organizationList = organizationKeys.list.base;

const unsubscribes: (() => void)[] = [];

/** Waits for the first read: a refetch after it sends a request of its own. */
const observeList = async (queryKey: QueryKey) => {
  const listFetch = vi.fn(async () => ({ results: [], totalSize: 0 }));
  unsubscribes.push(new QueryObserver(queryClient, { queryKey, queryFn: listFetch, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {}));
  await vi.waitFor(() => expect(queryClient.getQueryData(queryKey)).toBeDefined());
  return listFetch;
};

const updated = (subjectId: string, jitterWindow?: number): StreamSignal => ({
  type: 'channel.updated',
  organizationId: 'org-1',
  subjectId,
  ...(jitterWindow !== undefined && { jitterWindow }),
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => syncStore.setState({ caughtUpAt: Date.now() }));

afterEach(() => {
  for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  queryClient.clear();
  resetSyncCheckpoint();
});

describe('channel.updated', () => {
  it('refetches the channel lists on screen at catchup when this client missed a counter bump, as one whose stream was down during an archive', async () => {
    const projects = await observeList(projectList);
    const organizations = await observeList(organizationList);
    setSignalCounter('org-1', 'channel.updated', 3);

    await handleStreamCatchup({ organizations: { 'org-1': { signals: { 'channel.updated': 4 } } }, lanes: [], generation: 1 });

    // The counter tells that something in the organization changed, not what: the organization lists refetch too.
    await vi.waitFor(() => {
      expect(projects).toHaveBeenCalledTimes(2);
      expect(organizations).toHaveBeenCalledTimes(2);
    });
  });

  it('refetches a list on screen once for a burst of signals, as an archive with the channels inside sends one for each', async () => {
    const projects = await observeList(projectList);
    const organizations = await observeList(organizationList);

    for (const subjectId of ['p1', 'p2', 'p3']) handleStreamSignal(updated(subjectId));

    await vi.waitFor(() => expect(projects).toHaveBeenCalledTimes(2));
    await pause(200);
    expect(projects).toHaveBeenCalledTimes(2);
    // A channel below the organization leaves the organization lists alone.
    expect(organizations).toHaveBeenCalledOnce();
  });

  it("refetches the organization list on screen at this client's slot in the window its own update carries, past the burst wait", async () => {
    const organizations = await observeList(organizationList);

    handleStreamSignal(updated('org-1', 1_000));

    // Its slot in a window of 1 s is at 500 ms.
    await pause(300);
    expect(organizations).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(organizations).toHaveBeenCalledTimes(2), { timeout: 1_000 });
  });
});
