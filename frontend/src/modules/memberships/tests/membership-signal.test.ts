// review:unreviewed

import '~/query/tests/query-client-env';
import type { StreamSignal } from 'sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { listMyMemberships, reconnect } = vi.hoisted(() => ({ listMyMemberships: vi.fn(), reconnect: vi.fn() }));
vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), listMyMemberships }));
vi.mock('~/query/sync/stream-manager', () => ({ streamManager: { reconnect, store: { getState: () => ({ status: 'live' }) } } }));

const { queryClient } = await import('~/query/query-client');
const { keepOrgs, resetSyncCheckpoint } = await import('~/query/sync/sync-store');
const { meKeys } = await import('~/modules/me/query');
const { getCachedMemberships } = await import('~/modules/me/memberships-cache');
const { noteOwnWrite } = await import('~/lib/own-writes');
const { noteReturnedMembership } = await import('~/modules/memberships/member-refresh');
const { handleStreamSignal } = await import('~/query/sync/stream-signals');
await import('~/modules/memberships/memberships-module');

const membershipChanged = (requestId: string, organizationId = 'org-1'): StreamSignal => ({
  type: 'membership.changed',
  organizationId,
  subjectId: 'membership-1',
  requestId,
});
const membershipsInvalidated = () => queryClient.getQueryState(meKeys.memberships)?.isInvalidated;

beforeEach(() => {
  // The stream is registered for `org-1` only.
  keepOrgs(new Set(['org-1']));
  listMyMemberships.mockResolvedValue({ results: [], totalSize: 0 });
  queryClient.setQueryData(meKeys.memberships, { results: [], totalSize: 0 });
  noteOwnWrite('request-own');
});

afterEach(() => {
  queryClient.clear();
  resetSyncCheckpoint();
  vi.resetAllMocks();
});

describe('membership.changed', () => {
  it("refetches nothing on the echo of this tab's own write whose response the cache holds", () => {
    noteReturnedMembership('membership-1');
    handleStreamSignal(membershipChanged('request-own'));
    expect(membershipsInvalidated()).toBe(false);
  });

  it("invalidates the memberships when another request changed the same membership right after this tab's write", () => {
    noteReturnedMembership('membership-1');
    handleStreamSignal(membershipChanged('request-other'));
    expect(membershipsInvalidated()).toBe(true);
  });

  // A join or a leave stores no response: its flow, an app's own included, relies on the echo.
  it("invalidates the memberships on the echo of this tab's own write that stored no response", () => {
    handleStreamSignal(membershipChanged('request-own'));
    expect(membershipsInvalidated()).toBe(true);
  });

  // Catchup declares its lanes from the cached memberships: without the organization, changes made during the join are missed.
  it('reconnects for a joined organization once the cached memberships hold it', async () => {
    listMyMemberships.mockResolvedValue({ results: [{ organizationId: 'org-2' }], totalSize: 1 });
    const cachedAtReconnect: (string[] | undefined)[] = [];
    reconnect.mockImplementation(() => cachedAtReconnect.push(getCachedMemberships()?.map(({ organizationId }) => organizationId)));

    handleStreamSignal(membershipChanged('request-other', 'org-2'));

    await vi.waitFor(() => expect(reconnect).toHaveBeenCalled());
    expect(cachedAtReconnect).toEqual([['org-2']]);
  });
});
