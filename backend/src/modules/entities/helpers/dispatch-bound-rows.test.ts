import { type Access, appConfig, type EntityActionType, type SubjectForPermission } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import { readerFrames, type SubscriberAccess } from '#/modules/entities/helpers/dispatch-to-stream';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';

// Attachments bound to a bundle through `bundleId`. The template declares no binding: the test adds one to the stream
// and to the engine behind it.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { getDecisionsForAccesses } = await import('shared/permissions/engine/resolve-access');
  const productBindings = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
  const checkAccessFanout = (accesses: Access[], action: EntityActionType, subject: SubjectForPermission) =>
    getDecisionsForAccesses(
      shared.policyMatrix,
      accesses.map((access) => ('visitor' in access ? { memberships: [] } : access)),
      subject,
      { productBindings },
    ).map((can) => can[action]);
  return { ...shared, checkAccessFanout, bindingOf: (entityType: string) => shared.bindingOf(entityType, productBindings) };
});

const nullAncestors = Object.fromEntries(
  appConfig.channelEntityTypes.filter((type) => type !== 'organization').map((type) => [appConfig.entityIdColumnKeys[type], null]),
);
const member: SubscriberAccess = {
  userId: 'reader',
  isSystemAdmin: false,
  memberships: [
    { id: 'mem-1', userId: 'reader', channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: 'admin' } as MembershipBaseModel,
  ],
};

const event = (rows: Record<string, unknown>[]) =>
  ({
    type: 'attachment.created',
    action: 'create',
    entityType: 'attachment',
    tenantId: 'tenant-1',
    organizationId: 'org-1',
    ...nullAncestors,
    rows: rows.map((rowData, index) => ({ activityId: `act-${index}`, actorId: null, changedFields: null, stx: null, seq: index + 1, rowData })),
  }) as unknown as StreamProductEvent;

describe('a bound row on the stream', () => {
  it('never rides along with a row of the same place that its reader may read, in either order', () => {
    const plain = {
      id: 'att-plain',
      organizationId: 'org-1',
      ...nullAncestors,
      bundleId: null,
      createdBy: 'author',
      publishedAt: '2026-01-01T00:00:00.000Z',
    };
    const bound = {
      id: 'att-bound',
      organizationId: 'org-1',
      ...nullAncestors,
      bundleId: 'bundle-1',
      createdBy: 'author',
      publishedAt: '2026-01-01T00:00:00.000Z',
    };
    const named = (rows: Record<string, unknown>[]) =>
      readerFrames([member], event(rows)).flatMap((frame) => frame.rows.map(({ rowData }) => rowData.id));

    expect(named([plain, bound])).toEqual(['att-plain']);
    expect(named([bound, plain])).toEqual(['att-plain']);
  });
});
