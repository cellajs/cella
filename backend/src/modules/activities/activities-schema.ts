// review:unreviewed

import { z } from '@hono/zod-openapi';
import { activityActions, changeEventTypes } from 'shared';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { activitiesTable } from '#/modules/activities/activities-db';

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

/** An activity row as CDC sends it to the API: a row change, never an act. */
export const activitySchema = z.object({
  ...createSelectSchema(activitiesTable).omit(unsentActivityColumns).shape,
  // The table types these wider: it also stores acts, and `changedFields` is jsonb.
  action: z.enum(activityActions),
  tableName: z.string(),
  type: z.enum(changeEventTypes),
  changedFields: z.array(z.string()).nullable(),
});

export type WireActivity = z.infer<typeof activitySchema>;
