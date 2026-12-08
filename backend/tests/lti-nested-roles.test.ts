import type { ChannelEntityType, EntityType, RowToCheck } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import type { ActorBinding } from '#/core/context';
import { lisContextRoles, lisContextTypes, lisInstitutionRoles } from '#/lib/lti-vocabulary';
import { holdsLtiTabs, linkContext, ltiTabClosure } from '#/modules/lti-platform/helpers/context-channel';
import { ltiLaunchRoles } from '#/modules/lti-platform/helpers/lti-roles';
import { opensFor } from '#/modules/lti-platform/helpers/tab-audience';

// The permission engine on the deep fixture: elevated admin and staff roles also update the channels below their own.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const { deepEntityTypes, deepElevatedHierarchy: nested } = await import('shared/testing/deep-fixture');
  const { configurePolicyMatrix, getAllDecisions } = await import('shared/testing/policies');
  const editors = new Set(['admin', 'staff', 'owner']);
  // The matrix builder is typed by the app's entities and roles: the deep fixture's are cast.
  const policies = configurePolicyMatrix(
    deepEntityTypes as unknown as readonly EntityType[],
    ({ entityType, channels }) => {
      if (!['organization', 'course', 'courseSection', 'project'].includes(entityType)) return;
      const builders = channels as unknown as Record<string, Record<string, (cells: Record<string, 0 | 1>) => void>>;
      for (const roles of Object.values(builders))
        for (const [role, build] of Object.entries(roles)) build({ read: 1, update: editors.has(role) ? 1 : 0 });
    },
    { hierarchy: nested },
  );
  const idColumns: Record<string, string> = { organization: 'organizationId', course: 'courseId', courseSection: 'courseSectionId' };
  return {
    ...actual,
    hierarchy: nested,
    isChannel: nested.isChannel,
    isProduct: nested.isProduct,
    rowToCheck: (entityType: string, entity: Record<string, unknown> & { id: string }) => ({
      entityType,
      id: entity.id,
      channelIds: Object.fromEntries(nested.getOrderedAncestors(entityType).map((ancestor) => [ancestor, entity[idColumns[ancestor]] ?? null])),
    }),
    checkAccess: (access: { bindings: ActorBinding[]; actorId: string }, action: 'read' | 'update', row: RowToCheck) => {
      const { can, membership } = getAllDecisions(policies, access.bindings, row, {
        hierarchy: nested,
        actorId: access.actorId,
      });
      return { allowed: can[action], membership };
    },
  };
});

vi.mock('#/modules/lti-platform/launch-context.app', async (importOriginal) => {
  const template = (await import('./lti-template-answers')).templateLaunchContext(await importOriginal());
  return { ...template, ltiContextTypes: (channelType: string) => (channelType === 'courseSection' ? null : [lisContextTypes.group]) };
});

// Cast: the deep fixture's channel types are not the app's.
const course = 'course' as ChannelEntityType;
const courseSection = 'courseSection' as ChannelEntityType;
const ids = { organizationId: 'o1', courseId: 'c1' };
const membership = (channelType: string, channelId: string, role: string) =>
  ({ channelType, channelId, organizationId: ids.organizationId, role }) as unknown as ActorBinding;
const organizationAdmin = membership('organization', ids.organizationId, 'admin');
const courseStudent = membership('course', ids.courseId, 'student');
const courseTab = (audience: 'members' | 'editors') => ({
  channelType: course,
  channelId: ids.courseId,
  organizationId: ids.organizationId,
  audience,
});
const courseRow = { id: ids.courseId, organizationId: ids.organizationId };

describe('LTI roles and audiences on a nested hierarchy', () => {
  // Attack: an organization admin enrolled as a student would launch as Instructor if judged by all they hold.
  it('sends a member the context roles of their own membership on a tab for its members, whatever power reaches them from above', () => {
    const person = { personId: 'p1', memberships: [organizationAdmin, courseStudent] };
    expect(opensFor('members', person, course, courseRow)).toBe(true);
    expect(ltiLaunchRoles({ ...person, link: courseTab('members'), channel: courseRow })).toEqual([
      lisContextRoles.learner,
      lisInstitutionRoles.administrator,
    ]);
  });

  // Attack: an organization admin without a membership in the course is no member of it.
  it('lets an admin without a membership in by a tab for its editors alone, as what they may do there', () => {
    const admin = { personId: 'p2', memberships: [organizationAdmin] };
    expect(opensFor('members', admin, course, courseRow)).toBe(false);
    expect(opensFor('editors', admin, course, courseRow)).toBe(true);
    expect(ltiLaunchRoles({ ...admin, link: courseTab('editors'), channel: courseRow })).toEqual([
      lisContextRoles.instructor,
      lisInstitutionRoles.administrator,
    ]);
    expect(opensFor('editors', { personId: 'p3', memberships: [courseStudent] }, course, courseRow)).toBe(false);
  });

  // The template has no channel below the organization: its integration tests never meet `lti_tab_type_holds_no_tabs`.
  it('holds no LTI tabs in a channel type that is no context below one that is', () => {
    expect(holdsLtiTabs(course)).toBe(true);
    expect(holdsLtiTabs(courseSection)).toBe(false);
    expect(linkContext({ channelType: courseSection, channelId: 's1' })).toBeNull();
    const tab = { link: { enabled: true, channelType: courseSection, channelId: 's1' }, account: { status: 'active' as const } };
    expect(ltiTabClosure({ ...tab, installation: { channelTypes: [course, courseSection] }, archivedChannelIds: new Set() })).toBe(
      'lti_tab_type_holds_no_tabs',
    );
  });
});
