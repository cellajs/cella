// review:unreviewed

import type { Access, ChannelEntityType, EntityActionType, RowToCheck } from 'shared';
import { type DeepChannelType, type DeepRole, deepBinding } from 'shared/testing/deep-fixture';
import { describe, expect, it, vi } from 'vitest';
import type { ActorBinding } from '#/core/context';
import { lisContextRoles, lisContextTypes, lisInstitutionRoles } from '#/lib/lti-vocabulary';
import { holdsLtiTabs, linkContext, ltiTabBlockReason } from '#/modules/lti-platform/helpers/context-channel';
import { ltiLaunchRoles } from '#/modules/lti-platform/helpers/lti-roles';
import { opensFor } from '#/modules/lti-platform/helpers/tab-audience';

// The permission engine on the deep fixture: elevated admin and staff roles also update the channels below their own.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const { getDecision } = await import('shared/permissions/engine/check');
  const { configureDeepPermissions, deepElevatedHierarchy: nested } = await import('shared/testing/deep-fixture');
  const editors = new Set(['admin', 'staff', 'owner']);
  const rules = configureDeepPermissions(({ entityType, channels }) => {
    if (!['organization', 'course', 'courseSection', 'project'].includes(entityType)) return;
    // The template sets the participant's cell and rejects a row for it.
    for (const roles of Object.values(channels))
      for (const [role, build] of Object.entries(roles)) if (role !== 'participant') build({ read: 1, update: editors.has(role) ? 1 : 0 });
  }, nested);
  const idColumns: Record<string, string> = { organization: 'organizationId', course: 'courseId', courseSection: 'courseSectionId' };
  const rowToCheckFrom = (entityType: string, ids: Record<string, unknown>, { id }: { id: string }) => ({
    entityType,
    id,
    createdBy: null,
    channelIds: Object.fromEntries(nested.getOrderedAncestors(entityType).map((ancestor) => [ancestor, ids[idColumns[ancestor]] ?? null])),
  });
  return {
    ...actual,
    hierarchy: nested,
    rowToCheckFrom,
    rowToCheck: (entityType: string, entity: Record<string, unknown> & { id: string }) => rowToCheckFrom(entityType, entity, entity),
    isBlockedByArchive: (action: EntityActionType, row: RowToCheck, archivedIds: ReadonlySet<string>) =>
      actual.isBlockedByArchive(action, row, archivedIds, nested),
    checkAccess: (access: Access<ActorBinding>, action: 'read' | 'update', row: RowToCheck) => {
      const { can, membership } = getDecision(rules, access, row);
      return { allowed: can[action], membership };
    },
  };
});

vi.mock('#/lti.app', async () => {
  const { templateLtiApp: template } = await import('./lti-template-defaults');
  return { ...template, ltiContextTypes: (channelType: string) => (channelType === 'courseSection' ? null : [lisContextTypes.group]) };
});

// Cast: the deep fixture's channel types are not the app's.
const course = 'course' as ChannelEntityType;
const courseSection = 'courseSection' as ChannelEntityType;
const project = 'project' as ChannelEntityType;
const ids = { organizationId: 'o1', courseId: 'c1' };
const membership = (channelType: DeepChannelType, channelId: string, role: DeepRole): ActorBinding => ({
  ...deepBinding(channelType, channelId, role),
  organizationId: ids.organizationId,
});
const organizationAdmin = membership('organization', ids.organizationId, 'admin');
const courseStudent = membership('course', ids.courseId, 'student');
const courseTab = (audience: 'members' | 'editors') => ({
  channelType: course,
  channelId: ids.courseId,
  organizationId: ids.organizationId,
  audience,
});
const courseRow = { id: ids.courseId, organizationId: ids.organizationId, createdBy: null };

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
    expect(ltiTabBlockReason({ ...tab, installation: { channelTypes: [course, courseSection] }, archivedChannelIds: new Set() })).toBe(
      'lti_tab_type_holds_no_tabs',
    );
  });

  // Bug: the check read the tab's own channel alone, and a tab in a project kept launching once the course above was archived.
  it.each([
    { archived: 'the project', archivedIds: ['p1'], reason: 'lti_tab_channel_archived' },
    { archived: 'the course above it', archivedIds: ['c1'], reason: 'lti_tab_channel_archived' },
    { archived: 'another course', archivedIds: ['c2'], reason: null },
  ])('gives $reason for a tab in a project while $archived is archived', ({ archivedIds, reason }) => {
    const link = { ...ids, courseSectionId: 's1', enabled: true, channelType: project, channelId: 'p1' };
    const installed = { account: { status: 'active' as const }, installation: { channelTypes: [project] } };
    expect(ltiTabBlockReason({ link, ...installed, archivedChannelIds: new Set(archivedIds) })).toBe(reason);
  });
});
