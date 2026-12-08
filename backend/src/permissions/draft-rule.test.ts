import { type EntityType, hierarchy, type PolicyMatrix, policyMatrix, type SubjectForPermission } from 'shared';
import { deepDraftHierarchy, deepEntityTypes } from 'shared/testing/deep-fixture';
import { configurePolicyMatrix, getAllDecisions } from 'shared/testing/policies';
import { describe, expect, it } from 'vitest';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { actorMembership } from './tests/actor-membership';

// The engine's channel draft rule, row by grant: a draft shows to a member of it and to whoever may update it.
const orgId = 'org-1';

// `project` read grants at every level, with and without `update`. Organization admins and course staff are elevated.
const policies: PolicyMatrix = configurePolicyMatrix(
  deepEntityTypes as unknown as readonly EntityType[],
  ({ entityType, channels }) => {
    if ((entityType as string) !== 'project') return;
    const builders = channels as unknown as Record<string, Record<string, (perms: Record<string, 0 | 1>) => void>>;
    builders.organization.admin({ read: 1, update: 1 });
    builders.organization.member({ read: 1 });
    builders.course.staff({ read: 1, update: 1 });
    builders.courseSection.staff({ read: 1 });
    builders.courseSection.student({ read: 1 });
    builders.project.owner({ read: 1, update: 1 });
    builders.project.follower({ read: 1 });
  },
  { hierarchy: deepDraftHierarchy },
);

const membership = (channelType: string, channelId: string, role: string) => actorMembership(channelType, channelId, role, orgId);

const project = (publishedAt: string | null): SubjectForPermission => {
  const row = { id: 'project-1', publishedAt, createdBy: 'author', organizationId: orgId, courseId: 'course-1', courseSectionId: 'section-1' };
  // The fixture's channel types are not the app's: the subject is cast.
  return {
    entityType: 'project',
    id: row.id,
    createdBy: row.createdBy,
    channelIds: { organization: orgId, course: 'course-1', courseSection: 'section-1' },
    row,
  } as unknown as SubjectForPermission;
};

const reads = (memberships: MembershipBaseModel[], publishedAt: string | null = null, actor: { actorId?: string; isSystemAdmin?: boolean } = {}) =>
  getAllDecisions(policies, memberships, project(publishedAt), { actorId: 'actor', ...actor, hierarchy: deepDraftHierarchy, productBindings: [] }).can
    .read;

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

  it('reads a draft for a system admin, and for no one without a grant or a visitor', () => {
    expect(reads([], null, { isSystemAdmin: true })).toBe(true);
    expect(reads([])).toBe(false);
    expect(reads([], null, { actorId: undefined })).toBe(false);
  });

  it('refuses a row of a type with drafts that lacks publishedAt, which would read as published', () => {
    const { publishedAt: _, ...narrowed } = project(null).row ?? {};
    const subject = { ...project(null), row: narrowed };
    expect(() => getAllDecisions(policies, [], subject, { actorId: 'actor', hierarchy: deepDraftHierarchy, productBindings: [] })).toThrow(
      /publishedAt/,
    );
  });

  it.runIf(hierarchy.canDraft('organization'))('reads a draft organization for its own members alone', () => {
    const organization = { entityType: 'organization', id: orgId, channelIds: {}, row: { id: orgId, publishedAt: null } } as SubjectForPermission;
    const readsOrganization = (memberships: MembershipBaseModel[]) =>
      getAllDecisions(policyMatrix, memberships, organization, { actorId: 'actor' }).can.read;
    expect(readsOrganization([membership('organization', orgId, hierarchy.getDefaultRole('organization'))])).toBe(true);
    expect(readsOrganization([membership('organization', 'org-2', hierarchy.getMostPrivilegedRole('organization'))])).toBe(false);
  });
});
