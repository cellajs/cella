import { z } from '@hono/zod-openapi';
import { activityActions, appConfig, trackedEventTypes } from 'shared';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { activitiesTable } from '#/modules/activities/activities-db';
import { entityTypeSchema } from '#/schemas';
import { nullableStxBaseSchema } from '#/schemas/sync-transaction-schemas';

const activityActionSchema = z.enum(activityActions);

const resourceTypeSchema = z.enum(appConfig.resourceTypes);

const activityEventTypeSchema = z.enum(trackedEventTypes);

/**
 * The columns the CDC worker records and never sends the API in an activity. A product message shares one activity
 * across rows of many source transactions, and one transaction's context would be wrong for the others.
 */
export const auditOnlyColumns = {
  category: true,
  outcome: true,
  source: true,
  proofType: true,
  proofId: true,
  requestId: true,
  traceId: true,
  context: true,
  changes: true,
  details: true,
} as const;

/** An activity row as the CDC worker sends it to the API: a row change, never a security event. */
export const activitySchema = z.object({
  ...createSelectSchema(activitiesTable).omit(auditOnlyColumns).shape,
  // Explicit enum and jsonb schemas type the worker's message parse.
  entityType: entityTypeSchema.nullable(),
  resourceType: resourceTypeSchema.nullable(),
  action: activityActionSchema,
  tableName: z.string(),
  type: activityEventTypeSchema,
  changedFields: z.array(z.string()).nullable(),
  stx: nullableStxBaseSchema,
});

export type WireActivity = z.infer<typeof activitySchema>;
