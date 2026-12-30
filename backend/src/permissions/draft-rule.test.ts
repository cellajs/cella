// review:unreviewed

import { type Access, hierarchy, type RowToCheck } from 'shared';
import { appRules } from 'shared/permissions/check-access';
import { getDecision } from 'shared/permissions/engine/check';
import { configureDeepPermissions, deepDraftHierarchy, deepRow } from 'shared/testing/deep-fixture';
import { describe, expect, it } from 'vitest';
import type { MembershipBase } from '#/modules/memberships/helpers/select';
import { actorMembership } from './tests/actor-membership';

// The engine's channel draft rule: a draft shows to members of the channel itself and to whoever may update it.
const orgId = 'org-1';

// Organization admins and course staff are elevated.
const rules = configureDeepPermissions(({ entityType, channels }) => {
  if (entityType !== 'project') return;
  channels.organization.admin({ read: 1, update: 1 });
  channels.organization.member({ read: 1 });
  channels.course.staff({ read: 1, update: 1 });
  channels.courseSection.staff({ read: 1 });
  channels.courseSection.student({ read: 1 });
  channels.project.owner({ read: 1, update: 1 });
  channels.project.follower({ read: 1 });
}, deepDraftHierarchy);

const membership = (channelType: string, channelId: string, role: string) => actorMembership(channelType, channelId, role, orgId);

function project(publishedAt: string | null): RowToCheck {
  const row = { id: 'project-1', publishedAt, createdBy: 'author', organizationId: orgId, courseId: 'course-1', courseSectionId: 'section-1' };
  return deepRow({
    entityType: 'project',
    id: row.id,
    createdBy: row.createdBy,
    channelIds: { organization: orgId, course: 'course-1', courseSection: 'section-1' },
    fields: row,
  });
}

const actorWith = (memberships: MembershipBase[]): Access<MembershipBase> => ({ actorId: 'actor', bindings: memberships, scopes: null });

const reads = (memberships: MembershipBase[], publishedAt: string | null = null) =>
  getDecision(rules, actorWith(memberships), project(publishedAt)).can.read;

describe('the channel draft rule', () => {
  it('reads a published channel by its grants alone', () => {
    expect(reads([membership('organization', orgId, 'member')], '2026-01-01T00:00:00.000Z')).toBe(true);
  });

  it('reads a draft for a member of the channel itself, in any role', () => {
    expect(reads([membership('project', 'project-1', 'follower')])).toBe(true);
    expect(reads([membership('project', 'project-2', 'owner')])).toBe(false);
  });

  it('reads a draft for a grant above it that also holds update, and for no read-only grant', () => {
    expect(reads([membership('organization', orgId, 'admin')])).toBe(true);
    expect(reads([membership('course', 'course-1', 'staff')])).toBe(true);
    expect(reads([membership('course', 'course-2', 'staff')])).toBe(false);
    expect(reads([membership('organization', orgId, 'member')])).toBe(false);
    expect(reads([membership('courseSection', 'section-1', 'student')])).toBe(false);
  });

  it('reads a draft for no one without a grant, and for no visitor', () => {
    expect(reads([])).toBe(false);
    expect(getDecision(rules, { visitor: true }, project(null)).can.read).toBe(false);
  });

  it('rejects a row of a type with drafts that lacks publishedAt, which would read as published', () => {
    const { publishedAt: _, ...narrowed } = project(null).fields ?? {};
    const reader = actorWith([membership('courseSection', 'section-1', 'student')]);
    for (const fields of [narrowed, undefined]) expect(() => getDecision(rules, reader, { ...project(null), fields })).toThrow(/publishedAt/);
  });

  it.runIf(hierarchy.canDraft('organization'))('reads a draft organization for its own members alone', () => {
    const organization: RowToCheck = {
      entityType: 'organization',
      id: orgId,
      createdBy: null,
      channelIds: {},
      fields: { id: orgId, publishedAt: null },
    };
    const readsOrganization = (memberships: MembershipBase[]) => getDecision(appRules, actorWith(memberships), organization).can.read;
    expect(readsOrganization([membership('organization', orgId, hierarchy.getLeastPrivilegedRole('organization'))])).toBe(true);
    expect(readsOrganization([membership('organization', 'org-2', hierarchy.getMostPrivilegedRole('organization'))])).toBe(false);
  });
});
