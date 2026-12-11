// review status:unreviewed

import { describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { getUnseenCountsOp } from './get-unseen-counts';

// A system admin counts in an organization only as a member of it.
describe('getUnseenCountsOp: membership-less system admin', () => {
  it('returns {} for a system admin with no memberships', async () => {
    const ctx = { var: { user: { id: 'u1' }, userId: 'u1', isSystemAdmin: true, memberships: [] } } as unknown as UserContext;

    expect(await getUnseenCountsOp(ctx)).toEqual({});
  });
});
