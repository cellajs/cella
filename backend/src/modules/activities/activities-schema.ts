// review:unreviewed

import { z } from '@hono/zod-openapi';
import { activityActions, appConfig, changeEventTypes } from 'shared';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { activitiesTable } from '#/modules/activities/activities-db';
import { entityTypeSchema } from '#/schemas';
import { nullableStxBaseSchema } from '#/schemas/sync-transaction-schemas';

const activityActionSchema = z.enum(activityActions);

const resourceTypeSchema = z.enum(appConfig.resourceTypes);

const activityEventTypeSchema = z.enum(changeEventTypes);

/** Columns CDC never sends the API: one activity it sends can cover transactions with different provenance. */
export const unsentActivityColumns = {
  kind: true,
  outcome: true,
  source: true,
  proofType: true,
  proofId: true,
  requestId: true,
  traceId: true,
  sourceDetails: true,
  changes: true,
  details: true,
} as const;

/** An activity row as CDC sends it to the API: a row change, never a security event. */
export const activitySchema = z.object({
  ...createSelectSchema(activitiesTable).omit(unsentActivityColumns).shape,
  // Explicit enum and jsonb schemas type the parse of messages from CDC.
  entityType: entityTypeSchema.nullable(),
  resourceType: resourceTypeSchema.nullable(),
  action: activityActionSchema,
  tableName: z.string(),
  type: activityEventTypeSchema,
  changedFields: z.array(z.string()).nullable(),
  stx: nullableStxBaseSchema,
});

export type WireActivity = z.infer<typeof activitySchema>;
