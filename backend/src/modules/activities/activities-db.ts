import { index, jsonb, primaryKey, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import { activityActions, appConfig, type TrackedEventType } from 'shared';
import { activityChannelColumns } from '#/db/utils/channel-relation-columns';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import type { ActorId } from '#/db/utils/ids';
import { isoTimestampWithoutZone } from '#/db/utils/timestamp-columns';
import type { ActivityContext, ActivityDetails } from '#/modules/activities/activity-messages';
import type { SecurityEventType } from '#/modules/activities/security-event-types';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** Why an activity is kept and how it is filtered: `content` is a product row change, the rest audit records. */
export const activityCategories = ['content', 'access', 'admin', 'auth'] as const;

export const activityOutcomes = ['success', 'denied', 'failed'] as const;

/**
 * Where a write came from: `none` is a write outside the API and the jobs service (a console, a migration, the
 * retention procedure), `legacy` a row recorded before activities carried their context.
 */
export const activitySources = ['request', 'job', 'none', 'legacy'] as const;

/** The proof a request acted with. */
export const proofTypes = ['session', 'api_key', 'access_token'] as const;

export type ActivityCategory = (typeof activityCategories)[number];
export type ActivityOutcome = (typeof activityOutcomes)[number];
export type ProofType = (typeof proofTypes)[number];

/**
 * Append-only CDC log in weekly partitions, kept for `appConfig.retention.auditDays`; the retention run sweeps product
 * row changes (`content`) after `appConfig.retention.activityDays`. LSN-derived IDs make WAL replay idempotent; no
 * foreign keys.
 */
export const activitiesTable = snakeCase.table(
  'activities',
  {
    id: varchar({ length: maxLength.id }).notNull(),
    tenantId: varchar({ length: tenantIdLength }),
    /** A user or a service account: the actor of the write's context, else the row's writer column, else null. */
    actorId: uuid().$type<ActorId>(),
    entityType: varchar({ enum: appConfig.entityTypes }),
    resourceType: varchar({ enum: appConfig.resourceTypes }),
    /** Null for a security event, as `tableName` is. */
    action: varchar({ enum: activityActions }),
    tableName: varchar({ length: maxLength.field }),
    type: varchar().$type<TrackedEventType | SecurityEventType>().notNull(),
    subjectId: varchar({ length: maxLength.id }),
    ...activityChannelColumns(),
    createdAt: isoTimestampWithoutZone().defaultNow().notNull(),
    changedFields: jsonb().$type<string[]>(),
    stx: jsonb().$type<StxBase>(),
    // The defaults mark rows recorded before these columns: the CDC worker sets each of the three.
    category: varchar({ enum: activityCategories }).notNull().default('content'),
    outcome: varchar({ enum: activityOutcomes }).notNull().default('success'),
    source: varchar({ enum: activitySources }).notNull().default('legacy'),
    proofType: varchar({ enum: proofTypes }),
    /** A session id, an API key id, or an access token's grant id (a user's token) or key id (a service account's). */
    proofId: varchar({ length: maxLength.id }),
    /** The request's `X-Request-Id`. */
    requestId: uuid(),
    /** W3C trace id; null without telemetry. */
    traceId: varchar({ length: 32 }),
    context: jsonb().$type<ActivityContext>(),
    /** The old and the new value of each audited column a change moved; never product content. */
    changes: jsonb().$type<Record<string, [unknown, unknown]>>(),
    /** The declared detail keys of a security event. */
    details: jsonb().$type<ActivityDetails>(),
  },
  (table) => [
    // Composite PK required for range partitioning by created_at
    primaryKey({ columns: [table.id, table.createdAt] }),
    index('activities_created_at_index').on(table.createdAt.desc()),
    // Composite index for cursor-based scans
    index('activities_org_id_index').on(table.organizationId, table.id),
    // One subject's activities
    index('activities_entity_type_subject_id_index').on(table.entityType, table.subjectId),
  ],
);

export type ActivityModel = typeof activitiesTable.$inferSelect;
export type InsertActivityModel = typeof activitiesTable.$inferInsert;
