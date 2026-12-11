// review status:unreviewed

import { type Binding, createEntityHierarchy, hierarchy, mayAssignRole } from 'shared';
import { getAllDecisions } from 'shared/testing/policies';
import { configureWidePermissions, makeWideHierarchy, type WideRole, wideBinding, wideRoles, wideRow } from 'shared/testing/wide-fixture';
import { describe, expect, it } from 'vitest';
import { organizationMembershipBroughtAlong, resolveOrganizationMembershipRole } from './membership-helpers';

// Derived from the hierarchy so the test holds for any app role registry.
const mostPrivileged = hierarchy.getMostPrivilegedRole('organization');

describe('resolveOrganizationMembershipRole', () => {
  // The organization cannot declare `organizationRoles`: entity-hierarchy.test.ts covers a declared map.
  it('throws for a channel without an organizationRoles map: every role must name the organization role it brings along', () => {
    expect(() => resolveOrganizationMembershipRole('organization', mostPrivileged)).toThrow(/organizationRoles/);
  });
});

/** An accept brings along the organization at its `organizationRoles` role. */
describe("must not create an organization role above the inviter's through a channel invitation", () => {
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

  const project = { entityType: 'project', id: 'project-1', organizationId: 'org-1' };
  const organization = (role: 'admin' | 'member') => wideBinding('organization', project.organizationId, role);
  const inProject = (role: WideRole) => wideBinding('project', project.id, role);

  /** Channel types where an invitation to the project at `role` hands out a role the inviter may not assign. */
  const refusedOn = (inviter: Binding[], role: WideRole) => {
    const along = organizationMembershipBroughtAlong(project, role, hierarchy);
    return [{ channelType: 'project' as const, channelId: project.id, role }, ...(along ? [{ channelType: 'organization' as const, ...along }] : [])]
      .filter((grant) => {
        const channelIds = grant.channelType === 'organization' ? {} : { organization: project.organizationId };
        const row = wideRow({ entityType: grant.channelType, id: grant.channelId, channelIds });
        const options = { hierarchy };
        const allows = (bindings: Binding[]) => getAllDecisions(policyMatrix, { bindings }, row, options).can.update;
        return !mayAssignRole({ bindings: inviter }, { channel: row, role: grant.role, action: 'update' }, allows, options);
      })
      .map(({ channelType }) => channelType);
  };

  it('refuses a role the inviter holds on the project only, wherever the invitation would create it', () => {
    // A project admin who is a member above: the accept would make an organization admin.
    expect(refusedOn([organization('member'), inProject('admin')], 'admin')).toEqual(['organization']);
    // A project member who manages the project hands out no role above their own on it either.
    expect(refusedOn([organization('member'), inProject('member')], 'admin')).toEqual(['project', 'organization']);
  });

  it('lets an inviter hand out roles at or below their own, every role from an elevated role above, and the lowest role always (rightful)', () => {
    expect(refusedOn([organization('admin'), inProject('admin')], 'admin')).toEqual([]);
    expect(refusedOn([organization('member'), inProject('admin')], 'member')).toEqual([]);
    expect(refusedOn([organization('admin')], 'admin')).toEqual([]);
    expect(refusedOn([organization('member'), inProject('member')], 'guest')).toEqual([]);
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
