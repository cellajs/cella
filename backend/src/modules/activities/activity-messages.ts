import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import { activityCategories, activityOutcomes, activitySources, proofTypes } from '#/modules/activities/activities-db';
import type { SecurityEventType } from '#/modules/activities/security-event-types';
import { boundedRecord } from '#/schemas/common-schemas';

// The width of the session columns that hold the same hashes.
const hashSchema = z.string().max(64);

/** Where a request or a job came from, never the raw IP: the IP hashed with the actor's salt, its subnet hashed, and what the lookup and the user agent tell. */
const activityContextSchema = z.object({
  ipHash: hashSchema.optional(),
  ipSubnetHash: hashSchema.optional(),
  /** ISO 3166-1 alpha-2 region code. */
  country: z.string().length(2).optional(),
  asn: z.number().int().nonnegative().optional(),
  browser: z.string().max(maxLength.field).optional(),
  os: z.string().max(maxLength.field).optional(),
  /** The name of the job that wrote. */
  job: z.string().max(maxLength.field).optional(),
});

export type ActivityContext = z.infer<typeof activityContextSchema>;

/**
 * The body of the transactional `activityContextPrefix` message that opens a write: the CDC worker records it with
 * each change of that transaction. Each bound matches its activities column: a body that parses always inserts.
 */
export const writeContextSchema = z.object({
  source: z.enum(activitySources).extract(['request', 'job']),
  /** Null when the context names no actor, such as a job's or a sign-in's before its session: the row's writer then stands. */
  actorId: z.uuid().nullable(),
  proofType: z.enum(proofTypes).nullable(),
  proofId: z.string().max(maxLength.id).nullable(),
  requestId: z.uuid().nullable(),
  traceId: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .nullable(),
  context: activityContextSchema.nullable(),
});

export type WriteContext = z.infer<typeof writeContextSchema>;

/** Values a security event's `details` holds: a detail never nests an object. */
const detailValueSchema = z.union([z.string().max(maxLength.field), z.number(), z.boolean(), z.null()]);

export type ActivityDetails = Record<string, z.infer<typeof detailValueSchema>>;

/**
 * The body of the non-transactional `securityEventPrefix` message: a security event the CDC worker records as an
 * activity of its own. Without a request or a job its source is `none` and its context fields are null.
 */
export const securityEventMessageSchema = writeContextSchema.extend({
  source: z.enum(activitySources).exclude(['legacy']),
  // The API emits only a declared type; the worker, which loads no module, checks the text's bounds.
  type: z.custom<SecurityEventType>((value) => typeof value === 'string' && value.length > 0 && value.length <= maxLength.field),
  category: z.enum(activityCategories).exclude(['content']),
  outcome: z.enum(activityOutcomes),
  /** The moment of the event, which becomes `createdAt`: a second delivery then has the same key and inserts nothing. */
  at: z.iso.datetime(),
  entityType: z.enum(appConfig.entityTypes).nullable().default(null),
  resourceType: z.enum(appConfig.resourceTypes).nullable().default(null),
  subjectId: z.string().max(maxLength.id).nullable().default(null),
  tenantId: z.string().max(tenantIdLength).nullable().default(null),
  organizationId: z.uuid().nullable().default(null),
  // More keys than any declaration names.
  details: boundedRecord(detailValueSchema, 20).nullable().default(null),
});

export type SecurityEventMessage = z.infer<typeof securityEventMessageSchema>;
