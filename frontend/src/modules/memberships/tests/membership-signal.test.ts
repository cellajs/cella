// review:unreviewed

import '~/query/tests/query-client-env';
import type { StreamSignal } from 'sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The organization is registered on the stream, so the handler never reconnects.
vi.mock('~/query/sync/stream-manager', () => ({ streamManager: { reconnect: vi.fn() } }));
vi.mock('~/query/sync/sync-store', () => ({ syncStore: { getState: () => ({ orgs: { 'org-1': {} } }) } }));

const { queryClient } = await import('~/query/query-client');
const { meKeys } = await import('~/modules/me/query');
const { noteOwnWrite } = await import('~/lib/own-writes');
const { noteReturnedMembership } = await import('~/modules/memberships/member-refresh');
const { handleStreamSignal } = await import('~/query/sync/stream-signals');
await import('~/modules/memberships/memberships-module');

const membershipChanged = (requestId: string): StreamSignal => ({
  type: 'membership.changed',
  organizationId: 'org-1',
  subjectId: 'membership-1',
  requestId,
});
const membershipsInvalidated = () => queryClient.getQueryState(meKeys.memberships)?.isInvalidated;

beforeEach(() => {
  queryClient.setQueryData(meKeys.memberships, { results: [], totalSize: 0 });
  noteOwnWrite('request-own');
});

afterEach(() => queryClient.clear());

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
});
