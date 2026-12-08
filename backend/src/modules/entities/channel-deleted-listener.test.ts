import { describe, expect, it, vi } from 'vitest';
import { type ActivityEvent, activityBus } from '#/lib/activity-bus';
import { sendSignal } from '#/modules/entities/stream/send-signal';
import './entities-listeners';

// The template's one channel is the organization: a project below it stands in for the channels of an app, whose product
// bindings name types this hierarchy lacks.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const hierarchy = actual
    .createEntityHierarchy(actual.roles)
    .user()
    .organization({ roles: actual.roles.all, elevated: ['admin'], drafts: { prepareRoles: ['admin'] } })
    .channel('project', { parent: 'organization', roles: actual.roles.all })
    .product('attachment', { parent: 'organization', ...(actual.hierarchy.canDraft('attachment') && { drafts: true as const }) })
    .build();
  return {
    ...actual,
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
    appConfig: { ...actual.appConfig, entityTypes: hierarchy.allTypes, channelEntityTypes: hierarchy.channelTypes, productBindings: [] },
  };
});

vi.mock('#/modules/entities/stream/send-signal', () => ({ sendSignal: vi.fn() }));

const org = 'org-channel-deleted';

// The subject is built on the app's own hierarchy: every channel column it may ask for is present, null where unused.
const { appConfig: ownConfig } = await vi.importActual<typeof import('shared')>('shared');
const unusedChannelColumns = Object.fromEntries(
  ownConfig.channelEntityTypes.filter((type) => type !== 'organization').map((type) => [ownConfig.entityIdColumnKeys[type], null]),
);

/** A channel change as the CDC worker sends it, with the version it gave its signal: the rows a delete cascaded to send none. */
const projectEvent = (action: 'update' | 'delete', id: string, version: number) =>
  ({
    signalVersions: { [action === 'delete' ? 'channel.deleted' : 'channel.updated']: version },
    id: `activity-${action}-${id}`,
    type: action === 'delete' ? 'project.deleted' : 'project.updated',
    action,
    entityType: 'project',
    resourceType: null,
    tableName: 'projects',
    subjectId: id,
    tenantId: 'tenant-1',
    organizationId: org,
    rowData: { ...unusedChannelColumns, id, organizationId: org, createdBy: null },
    rows: null,
    trace: null,
    stx: null,
  }) as unknown as ActivityEvent; // A fixture of the fields the listener reads, not a whole activity row.

/** The readers of one project, the audience its signals go to. */
const readersOf = (id: string) => ({ kind: 'readers', action: 'read', subject: expect.objectContaining({ entityType: 'project', id }) });

describe('entities listeners: a channel below the organization is updated or deleted', () => {
  it('names each channel to its own readers only, never to every reader of the organization, with the version its change gave the signal', async () => {
    // An archive with the channels inside updates each of them, and each change carries a version of its own.
    activityBus.emit(projectEvent('update', 'project-1', 5));
    activityBus.emit(projectEvent('update', 'project-2', 6));
    activityBus.emit(projectEvent('delete', 'project-1', 7));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // A client that was away gets the versions at catchup and runs the handler of each type once.
    expect(vi.mocked(sendSignal).mock.calls).toEqual([
      ['channel.updated', readersOf('project-1'), { organizationId: org, subjectId: 'project-1', version: 5 }],
      ['channel.updated', readersOf('project-2'), { organizationId: org, subjectId: 'project-2', version: 6 }],
      ['channel.deleted', readersOf('project-1'), { organizationId: org, subjectId: 'project-1', version: 7 }],
    ]);
  });
});

/** A change of the organization's own row as the CDC worker sends it: its activity names the organization by the row's id. */
const organizationEvent = (action: 'create' | 'update' | 'delete') =>
  ({
    ...(action === 'update' && { signalVersions: { 'channel.updated': 4 } }),
    id: `activity-${action}-${org}`,
    type: `organization.${action}d`,
    action,
    entityType: 'organization',
    resourceType: null,
    tableName: 'organizations',
    subjectId: org,
    tenantId: 'tenant-1',
    organizationId: org,
    rowData: { id: org, tenantId: 'tenant-1', createdBy: null },
    rows: null,
    trace: null,
    stx: null,
  }) as unknown as ActivityEvent; // A fixture of the fields the listener reads, not a whole activity row.

describe("entities listeners: an organization's own row changes", () => {
  it('names its update to every reader of the organization, with its version, and its create and delete to nobody', async () => {
    for (const action of ['create', 'update', 'delete'] as const) activityBus.emit(organizationEvent(action));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // `sendSignal` adds the spread window to a frame for every reader of an organization (send-signal.test.ts).
    expect(vi.mocked(sendSignal).mock.calls).toEqual([
      [
        'channel.updated',
        { kind: 'readers', action: 'read', subject: expect.objectContaining({ entityType: 'organization', id: org }) },
        { organizationId: org, subjectId: org, version: 4 },
      ],
    ]);
  });
});
