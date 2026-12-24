// review:unreviewed

import { date, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { defineTable } from '#/db/utils/define-table';
import type { ActorId } from '#/db/utils/ids';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';

/** Who can act and be identified in provenance: a human user, or a service account behind an API key. */
export const actorKinds = ['user', 'service_account'] as const;
export type ActorKind = (typeof actorKinds)[number];

/**
 * Supertable that writer columns reference, holding the facts that change too often for a kind's own table.
 * `insertActors` writes a row in the same transaction as its kind's row.
 */
export const actorsTable = defineTable('actors', {
  id: uuid().primaryKey().$defaultFn(generateId).$type<ActorId>(),
  kind: varchar({ enum: actorKinds }).notNull(),
  /** Changes on every write to the user's memberships (`db/membership-rules.ts`); keys the membership cache. */
  bindingsVersion: uuid().notNull().defaultRandom(),
  /** Last authenticated GET of a user, or last request of a service account; written at most every five minutes. */
  lastSeenAt: isoTimestamp(),
  /** The user's last completed sign-in; while null, a sign-in gets the welcome redirect and no new-device email. */
  lastSignInAt: isoTimestamp(),
  /** A user's last active day across `active_days`; null for a service account. */
  lastActiveDay: date({ mode: 'string' }),
  /** The user's active day before `lastActiveDay`; null until a second. */
  previousActiveDay: date({ mode: 'string' }),
  createdAt: timestampColumns.createdAt,
});
