// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import { activityKinds, activityOutcomes, activitySources, proofTypes } from '#/modules/activities/activities-db';
import type { SecurityEventType } from '#/modules/activities/security-event-types';
import { boundedRecord } from '#/schemas/common-schemas';

// The width of the session columns that hold the same hashes.
const hashSchema = z.string().max(64);

/** Where a request or a job came from: hashes of the IP and its subnet, never the raw IP. */
const sourceDetailsSchema = z.object({
  ipHash: hashSchema.optional(),
  ipSubnetHash: hashSchema.optional(),
  /** ISO 3166-1 alpha-2 region code. */
  country: z.string().length(2).optional(),
  asn: z.number().int().nonnegative().optional(),
  browser: z.string().max(maxLength.field).optional(),
  os: z.string().max(maxLength.field).optional(),
  /** The name of the job that wrote. */
  job: z.string().max(maxLength.field).optional(),
  /** The `operationId` of the route that wrote. */
  operationId: z.string().max(maxLength.field).optional(),
  /** W3C span id of the span the write ran in, in the trace of the activity's `traceId`. */
  spanId: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
});

export type SourceDetails = z.infer<typeof sourceDetailsSchema>;

/**
 * Body of the transactional `provenancePrefix` message; CDC records it with each change of its transaction.
 * Each limit matches its `activities` column: a body that parses always inserts.
 */
export const writeProvenanceSchema = z.object({
  source: z.enum(activitySources).extract(['request', 'job']),
  /** Null for a provenance without an actor, e.g. a job's: the activity takes the row's writer column. */
  actorId: z.uuid().nullable(),
  proofType: z.enum(proofTypes).nullable(),
  proofId: z.string().max(maxLength.id).nullable(),
  requestId: z.uuid().nullable(),
  traceId: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .nullable(),
  sourceDetails: sourceDetailsSchema.nullable(),
});

export type WriteProvenance = z.infer<typeof writeProvenanceSchema>;

/** Values a security event's `details` holds: a detail never nests an object. */
const detailValueSchema = z.union([z.string().max(maxLength.field), z.number(), z.boolean(), z.null()]);

export type ActivityDetails = Record<string, z.infer<typeof detailValueSchema>>;

/** Body of the non-transactional `securityEventPrefix` message, which CDC records as an activity of its own. */
export const securityEventMessageSchema = writeProvenanceSchema.extend({
  source: z.enum(activitySources).exclude(['legacy']),
  // The API emits only a declared type; CDC loads no module and checks only the text's length.
  type: z.custom<SecurityEventType>((value) => typeof value === 'string' && value.length > 0 && value.length <= maxLength.field),
  kind: z.enum(activityKinds).exclude(['content']),
  outcome: z.enum(activityOutcomes),
  /** The event's moment, stored as `createdAt`: a second delivery has the same key and inserts nothing. */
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
