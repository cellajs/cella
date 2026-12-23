// review:unreviewed

import type { Access, Binding } from 'shared';
import { mayAssignRole } from 'shared/permissions/engine/role-assignment';
import { configureWidePermissions, makeWideHierarchy, type WideRole, wideBinding, wideRow } from 'shared/testing/wide-fixture';
import { describe, expect, it } from 'vitest';

const inviterWith = (bindings: Binding[]): Access => ({ actorId: 'inviter', bindings, scopes: null });

/** The rank rule an invitation, a role change and a removal share. */
describe("must not hand out a role above the inviter's own on a channel", () => {
  const hierarchy = makeWideHierarchy({ organization: ['admin'] });
  const rules = configureWidePermissions(({ entityType, channels }) => {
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

  const mayAssign = (inviter: Binding[], role: WideRole) => mayAssignRole(rules, inviterWith(inviter), { channel: project, role, action: 'update' });

  it('rejects a project member who manages the project a role above their own', () => {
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
