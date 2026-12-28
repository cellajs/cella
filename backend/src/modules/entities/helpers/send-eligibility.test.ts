// review:unreviewed

import { type Access, appConfig, type EntityActionType, type RowToCheck } from 'shared';
import { existingRowColumns } from 'shared/testing/existing-row-columns';
import { describe, expect, it, vi } from 'vitest';
import { readerFrames, type SubscriberAccess } from '#/modules/entities/helpers/send-to-stream';
import { mockProductEvent } from '#/modules/entities/stream/tests/product-event';
import { organizationMembership } from '#/modules/entities/stream/tests/stream-subscriber';
import { adminRole, memberRole } from '../../../../tests/fixtures';

// The template grants no `own` read: the mock adds an `own` read to reach the author re-check in `readerFrames`.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { appRules } = await import('shared/permissions/check-access');
  const { getDecisionsForAccesses } = await import('shared/permissions/engine/check');
  const { policyEntry } = await import('shared/testing/policies');
  const [adminRole, ...plainRoles] = shared.hierarchy.getRoles('organization');
  const attachment = [
    policyEntry('organization', adminRole, { read: 1 }),
    ...plainRoles.map((role) => policyEntry('organization', role, { read: 'own' })),
  ];
  const rules = { ...appRules, policyMatrix: { attachment } };
  const checkAccessPerActor = (accesses: Access[], action: EntityActionType, row: RowToCheck) =>
    getDecisionsForAccesses(rules, accesses, row).map((can) => can[action]);
  return { ...shared, checkAccessPerActor };
});

const org = 'org-eligibility';
const otherOrg = 'org-elsewhere';

const nullAncestorScopes = Object.fromEntries(
  appConfig.channelEntityTypes
    .filter((channelType) => channelType !== 'organization')
    .map((channelType) => [appConfig.entityIdColumnKeys[channelType], null]),
);

/** An event of rows in one place, each with an author; `publishedAt: null` makes a row a draft. */
const eventOf = (rows: { id: string; createdBy: string; publishedAt?: null }[]) =>
  mockProductEvent({
    type: 'attachment.created',
    action: 'create',
    entityType: 'attachment',
    organizationId: org,
    rows: rows.map((rowData, index) => ({
      activityId: `act-${index}`,
      actorId: null,
      changedFields: null,
      stx: null,
      seq: index + 1,
      rowData: { organizationId: org, ...nullAncestorScopes, ...existingRowColumns('attachment'), ...rowData },
    })),
  });

/** The row ids each subscriber learns of, in the subscribers' order. */
const idsPerSubscriber = (subscribers: SubscriberAccess[], event: ReturnType<typeof eventOf>) => {
  const frames = readerFrames(subscribers, event);
  return subscribers.map((subscriber) =>
    frames.filter(({ readers }) => readers.includes(subscriber)).map(({ rows }) => rows.map(({ rowData }) => rowData.id)),
  );
};

const subscriberOf = (userId: string, ...memberships: SubscriberAccess['memberships']): SubscriberAccess => ({ userId, memberships });

/** Every member may read their own rows only, and an organization admin all of them. */
describe('readerFrames: who learns which row ids', () => {
  const event = eventOf([
    { id: 'by-author-1', createdBy: 'author' },
    { id: 'by-removed', createdBy: 'removed' },
    { id: 'by-author-2', createdBy: 'author' },
    { id: 'draft-by-author', createdBy: 'author', publishedAt: null },
  ]);

  it('must not give a row id to a subscriber who may not read the row: an author gets their own rows only, and nobody a draft', () => {
    const admin = subscriberOf('admin', organizationMembership(org, adminRole, 'admin'));
    const author = subscriberOf('author', organizationMembership(org, memberRole, 'author'));
    const member = subscriberOf('member', organizationMembership(org, memberRole, 'member'));
    // The author of a row whose membership is gone, and an admin of another organization, on the topic all the same.
    const removed = subscriberOf('removed');
    const otherAdmin = subscriberOf('other-admin', organizationMembership(otherOrg, adminRole, 'other-admin'));

    expect(idsPerSubscriber([member, removed, admin, otherAdmin, author], event)).toEqual([
      [],
      [],
      [['by-author-1', 'by-removed', 'by-author-2']],
      [],
      [['by-author-1', 'by-author-2']],
    ]);
  });

  it('must not let a malformed membership deny anyone but its holder', () => {
    const malformed = { ...organizationMembership(otherOrg, memberRole, 'broken'), channelId: '' };
    const broken = subscriberOf('broken', organizationMembership(org, adminRole, 'broken'), malformed);
    const admin = subscriberOf('admin', organizationMembership(org, adminRole, 'admin'));

    expect(idsPerSubscriber([broken, admin], event)).toEqual([[], [['by-author-1', 'by-removed', 'by-author-2']]]);
  });
});
