// review status:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { type ActivityEvent, activityBus } from '#/lib/activity-bus';
import { endBroughtAlongMemberships } from '#/modules/memberships/operations/end-brought-along-memberships';
import './memberships-listeners';

// The template's one channel is the organization: a project below it stands in for the channels of an app.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const hierarchy = actual
    .createEntityHierarchy(actual.roles)
    .user()
    .organization({ roles: actual.roles.all, broughtAlongRole: actual.roles.all.at(-1) })
    .channel('project', { parent: 'organization', roles: actual.roles.all })
    .build();
  return { ...actual, hierarchy, appConfig: { ...actual.appConfig, channelEntityTypes: hierarchy.channelTypes } };
});

vi.mock('#/modules/memberships/operations/end-brought-along-memberships', () => ({ endBroughtAlongMemberships: vi.fn(async () => []) }));

const org = 'org-brought-along';

/** A delete in the shape CDC hands to the API. */
const deleted = (entityType: string | null, rowData: Record<string, unknown>) =>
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
  }) as unknown as ActivityEvent; // A fixture of the fields the listeners read, not a whole activity row.

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('memberships listeners: a membership below the organization ends', () => {
  it('checks the brought-along memberships of whoever lost one below the organization, and of no one who left it', async () => {
    activityBus.emit(deleted(null, { id: 'membership-1', channelType: 'project', channelId: 'project-1', organizationId: org, userId: 'user-a' }));
    activityBus.emit(deleted(null, { id: 'membership-2', channelType: 'organization', channelId: org, organizationId: org, userId: 'user-b' }));
    await settle();

    expect(vi.mocked(endBroughtAlongMemberships).mock.calls).toEqual([[{ organizationId: org, userIds: ['user-a'] }]]);
  });

  it("checks the whole organization on a channel's delete, and once more for the deletes that arrive while it reads", async () => {
    for (const id of ['project-1', 'project-2', 'project-3']) activityBus.emit(deleted('project', { id, organizationId: org }));
    await settle();

    expect(vi.mocked(endBroughtAlongMemberships).mock.calls).toEqual([[{ organizationId: org }], [{ organizationId: org }]]);
  });
});
