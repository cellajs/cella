// review:unreviewed

import { hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { resolveChannelListFilters } from '#/modules/entities/operations/channel-list';

// Cast: a test mock, and each rejection below returns before the context is read.
const ctx = { var: { user: { id: 'caller' }, memberships: [] } } as unknown as UserContext;

// No list of cella itself passes `scope`: the list of an app's channel below the organization relies on these rejections.
describe('resolveChannelListFilters', () => {
  it.each([
    ['no organization', {}],
    ['an organization and another user', { organizationId: 'org-1', memberUserId: 'other' }],
    ['an organization and a role', { organizationId: 'org-1', role: hierarchy.getMostPrivilegedRole('organization') }],
  ])('must not list every readable row for a scope that specifies %s', async (_named, input) => {
    await expect(resolveChannelListFilters(ctx, 'organization', { scope: 'organization', ...input })).rejects.toMatchObject({
      status: 400,
      type: 'invalid_request',
      meta: { reason: 'organization_scope' },
    });
  });
});
