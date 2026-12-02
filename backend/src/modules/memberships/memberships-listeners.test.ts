import { describe, expect, it, vi } from 'vitest';
import { type ActivityEvent, activityBus } from '#/lib/activity-bus';
import { endLoneOrganizationMemberships } from '#/modules/memberships/operations/end-lone-organization-memberships';
import './memberships-listeners';

// The template's one channel is the organization: a project below it stands in for the channels of an app.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const hierarchy = actual
    .createEntityHierarchy(actual.roles)
    .user()
    .organization({ roles: actual.roles.all })
    .channel('project', { parent: 'organization', roles: actual.roles.all })
    .build();
  return { ...actual, hierarchy, appConfig: { ...actual.appConfig, channelEntityTypes: hierarchy.channelTypes } };
});

vi.mock('#/modules/memberships/operations/end-lone-organization-memberships', () => ({ endLoneOrganizationMemberships: vi.fn(async () => []) }));

const org = 'org-lone-memberships';

/** A delete as the CDC worker hands it to the API, with the fields the listeners read. */
const deleted = (entityType: string | null, rowData: Record<string, unknown>, formerMemberIds?: string[]) =>
  ({
    id: `activity-${String(rowData.id)}`,
    type: `${entityType ?? 'membership'}.deleted`,
    action: 'delete',
    entityType,
    resourceType: entityType ? null : 'membership',
    subjectId: rowData.id,
    tenantId: 'tenant-1',
    organizationId: org,
    rowData,
    rows: null,
    trace: null,
    stx: null,
    formerMemberIds,
  }) as unknown as ActivityEvent; // A fixture of the fields the listeners read, not a whole activity row.

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('memberships listeners: a membership below the organization ends', () => {
  it('checks the organization membership of whoever lost one below it, and of no one who left the organization', async () => {
    activityBus.emit(deleted(null, { id: 'membership-1', channelType: 'project', channelId: 'project-1', organizationId: org, userId: 'user-a' }));
    activityBus.emit(deleted(null, { id: 'membership-2', channelType: 'organization', channelId: org, organizationId: org, userId: 'user-b' }));
    await settle();

    expect(vi.mocked(endLoneOrganizationMemberships).mock.calls).toEqual([[{ organizationId: org, userIds: ['user-a'] }]]);
  });

  it("checks those a channel's delete names, whose memberships went with it unannounced", async () => {
    activityBus.emit(deleted('project', { id: 'project-1', organizationId: org }, ['user-a', 'user-b']));
    activityBus.emit(deleted('project', { id: 'project-2', organizationId: org }));
    await settle();

    expect(vi.mocked(endLoneOrganizationMemberships).mock.calls).toEqual([[{ organizationId: org, userIds: ['user-a', 'user-b'] }]]);
  });
});
