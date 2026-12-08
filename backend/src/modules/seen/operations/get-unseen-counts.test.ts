import { describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { getUnseenCountsOp } from './get-unseen-counts';

// A system admin's bypass widens rows inside an organization but adds no organization to the counts.
describe('getUnseenCountsOp: membership-less system admin', () => {
  it('returns {} for a system admin with no memberships (grouped by membership, not by bypass)', async () => {
    const ctx = { var: { user: { id: 'u1' }, userId: 'u1', isSystemAdmin: true, memberships: [] } } as unknown as UserContext;

    expect(await getUnseenCountsOp(ctx)).toEqual({});
  });
});
