// review status:unreviewed

import { faker } from '@faker-js/faker';
import type { ProductEntityType } from 'shared';
import { homeChannelOf } from '#/db/utils/home-channel';
import type { InsertNotificationModel } from '#/modules/notification/notification-db';
import type { NotificationKind } from '#/modules/notification/notification-kinds';
import type { NotificationSubjectRow } from '#/modules/notification/notification-sources';

const dayMs = 24 * 60 * 60 * 1000;

/** Share of seeded rows marked read; the rest keep the badge count non-zero. */
const readProbability = 0.4;

/** At most 14 days old: the inbox looks recent and rows stay inside `retention.activityDays`. */
function seedNotificationDate(subjectAt: string): string {
  const base = Math.max(Date.parse(subjectAt), Date.now() - 14 * dayMs);
  const jitter = faker.number.int({ min: 60_000, max: 6 * 60 * 60_000 });
  return new Date(Math.min(base + jitter, Date.now())).toISOString();
}

/**
 * An inbox row for a seeded subject; `emailedAt` is stamped on every row: no digest emails seeded activity.
 * The seed script skips the actor and finds its rows by the `seed:` prefix of `activityId`.
 */
export function mockSeedNotification(
  productType: ProductEntityType,
  subject: NotificationSubjectRow & { tenantId: string; createdAt: string },
  kind: NotificationKind,
  userId: string,
  actorId: string | null,
): InsertNotificationModel {
  const createdAt = seedNotificationDate(subject.createdAt);
  return {
    userId,
    actorId,
    kind,
    productType,
    subjectId: subject.id,
    contextId: subject.id,
    ...homeChannelOf(productType, subject),
    organizationId: subject.organizationId,
    tenantId: subject.tenantId,
    activityId: `seed:${subject.id}`,
    createdAt,
    readAt: faker.datatype.boolean({ probability: readProbability }) ? createdAt : null,
    emailedAt: createdAt,
  };
}
