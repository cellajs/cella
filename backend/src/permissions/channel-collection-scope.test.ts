import type { Access, ChannelEntityType, EntityHierarchy, EntityType, PolicyMatrix } from 'shared';
import { deepElevatedHierarchy, deepEntityTypes } from 'shared/testing/deep-fixture';
import { configurePolicyMatrix } from 'shared/testing/policies';
import { describe, expect, it } from 'vitest';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { draftChannelVisibleTo } from '#/permissions/channel-collection-scope';
import { actorMembership } from './tests/actor-membership';

const orgId = 'org-1';

// Deep synthetic hierarchy: `project` read grants at three ancestor levels, with and without `update` (the draft-visibility split).
// Organization admins and course staff are elevated: only they manage a project from above.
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
  },
  { hierarchy: deepElevatedHierarchy },
);

const membership = (channelType: string, channelId: string, role: string) => actorMembership(channelType, channelId, role, orgId);

const accessOf = (memberships: MembershipBaseModel[], isSystemAdmin = false): Access<MembershipBaseModel> => ({
  actorId: 'actor',
  isSystemAdmin,
  memberships,
  scopes: null,
});

const rules = { policies, hierarchy: deepElevatedHierarchy as unknown as EntityHierarchy };

describe('draftChannelVisibleTo', () => {
  const project = (publishedAt: string | null) => ({
    id: 'project-1',
    publishedAt,
    organizationId: orgId,
    courseId: 'course-1',
    courseSectionId: 'section-1',
  });

  const shows = (memberships: MembershipBaseModel[], publishedAt: string | null = null, access = accessOf(memberships)) =>
    draftChannelVisibleTo('project' as ChannelEntityType, project(publishedAt), access, rules);

  it('shows a published channel whatever the grant: the read check is the caller', () => {
    expect(shows([], '2026-01-01T00:00:00.000Z')).toBe(true);
  });

  it('shows a draft to a member of the channel itself, in any role', () => {
    expect(shows([membership('project', 'project-1', 'member')])).toBe(true);
    expect(shows([membership('project', 'project-2', 'owner')])).toBe(false);
  });

  it('shows a draft to a grant above it that also holds update on the type, and to no read-only grant', () => {
    expect(shows([membership('organization', orgId, 'admin')])).toBe(true);
    expect(shows([membership('course', 'course-1', 'staff')])).toBe(true);
    expect(shows([membership('course', 'course-2', 'staff')])).toBe(false);
    expect(shows([membership('organization', orgId, 'member')])).toBe(false);
    expect(shows([membership('courseSection', 'section-1', 'student')])).toBe(false);
  });

  it('shows a draft to a system admin and to no one without a grant', () => {
    expect(shows([], null, accessOf([], true))).toBe(true);
    expect(shows([])).toBe(false);
    expect(shows([], null, { visitor: true })).toBe(false);
  });

  it('shows a draft organization to its own members alone', () => {
    const organization = { id: orgId, publishedAt: null };
    const showsOrganization = (memberships: MembershipBaseModel[]) =>
      draftChannelVisibleTo('organization', organization, accessOf(memberships), { policies });
    expect(showsOrganization([membership('organization', orgId, 'member')])).toBe(true);
    expect(showsOrganization([membership('organization', 'org-2', 'admin')])).toBe(false);
  });
});
