// review status:unreviewed

import { type Binding, createEntityHierarchy, mayAssignRole } from 'shared';
import { getAllDecisions } from 'shared/testing/policies';
import { configureWidePermissions, makeWideHierarchy, type WideRole, wideBinding, wideRoles, wideRow } from 'shared/testing/wide-fixture';
import { describe, expect, it } from 'vitest';

/** The rank rule an invitation, a role change and a removal share. */
describe("must not hand out a role above the inviter's own on a channel", () => {
  const hierarchy = makeWideHierarchy({ organization: ['admin'] });
  const { policyMatrix } = configureWidePermissions(({ entityType, channels }) => {
    if (entityType === 'organization') {
      channels.organization.admin({ read: 1, update: 1, delete: 1 });
      channels.organization.member({ read: 1 });
    }
    if (entityType === 'project') {
      channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
      channels.organization.member({ read: 1 });
      channels.project.admin({ read: 1, update: 1, delete: 1 });
      // Project members manage the project, the cell an app sets to let them invite.
      channels.project.member({ read: 1, update: 1 });
      channels.project.guest({ read: 1 });
    }
  }, hierarchy);

  const project = wideRow({ entityType: 'project', id: 'project-1', channelIds: { organization: 'org-1' } });
  const organization = (role: 'admin' | 'member') => wideBinding('organization', 'org-1', role);
  const inProject = (role: WideRole) => wideBinding('project', 'project-1', role);

  const mayAssign = (inviter: Binding[], role: WideRole) => {
    const options = { hierarchy };
    const allows = (bindings: Binding[]) => getAllDecisions(policyMatrix, { bindings }, project, options).can.update;
    return mayAssignRole({ bindings: inviter }, { channel: project, role, action: 'update' }, allows, options);
  };

  it('refuses a project member who manages the project a role above their own', () => {
    expect(mayAssign([organization('member'), inProject('member')], 'admin')).toBe(false);
  });

  it('lets an inviter hand out roles at or below their own, every role from an elevated role above, and the lowest role always (rightful)', () => {
    expect(mayAssign([organization('admin'), inProject('admin')], 'admin')).toBe(true);
    expect(mayAssign([organization('member'), inProject('admin')], 'admin')).toBe(true);
    expect(mayAssign([organization('member'), inProject('admin')], 'member')).toBe(true);
    expect(mayAssign([organization('admin')], 'admin')).toBe(true);
    expect(mayAssign([organization('member'), inProject('member')], 'guest')).toBe(true);
  });
});

/** The least role, `guest` here, is open to every inviter; the default role `member` above it is not. */
describe('must not hand out the default role through the least role every inviter may give', () => {
  const startsAtMember = createEntityHierarchy(wideRoles).user().organization({ roles: wideRoles.all, defaultRole: 'member' }).build();
  const row = wideRow({ entityType: 'organization', id: 'org-1', channelIds: {} });
  const noAncestorGrant = () => false;
  const mayGrant = (role: WideRole, inviterRole: WideRole) =>
    mayAssignRole({ bindings: [wideBinding('organization', 'org-1', inviterRole)] }, { channel: row, role, action: 'update' }, noAncestorGrant, {
      hierarchy: startsAtMember,
    });

  it('refuses a guest who invites at the default role, and lets the guest give the least role and a member the default (rightful)', () => {
    expect(startsAtMember.getDefaultRole('organization')).toBe('member');
    expect(mayGrant('member', 'guest')).toBe(false);
    expect(mayGrant('guest', 'guest')).toBe(true);
    expect(mayGrant('member', 'member')).toBe(true);
  });
});
