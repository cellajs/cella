// review:unreviewed

import { z } from '@hono/zod-openapi';
import { activityActions, appConfig } from 'shared';
import { schemaTags } from '#/core/schema-tags';
import { maxStreamChangeIds } from '#/modules/entities/stream/frames';
import { validIdSchema } from '#/schemas/common-schemas';
import { mockStreamChange, mockStreamError, mockStreamSignal } from '#/schemas/stream-mocks';
import { stxIdsSchema } from '#/schemas/sync-transaction-schemas';

/** The client patches every host column its own `productEmbeddings` config declares for the embedded product. */
const propagationHintSchema = z.object({
  embeddedProductType: z.enum(appConfig.productEntityTypes).describe('Embedded product type whose change triggered the propagation.'),
  update: z.array(z.string()).describe('Embedded row IDs whose cached copies in host rows require a refresh.'),
  remove: z.array(z.string()).describe('Deleted or soft-deleted embedded row IDs to remove from host rows.'),
});

const catchupPropagationHintSchema = propagationHintSchema.extend({
  overflow: z
    .boolean()
    .optional()
    .describe(
      'Set when more embedded rows changed than a single hint can list; `update` and `remove` are empty and the client refetches host lists for the organization.',
    ),
});

/** Metadata for a single changed row in a stream change frame; clients fetch row content separately. */
const streamChangeRowSchema = z.object({
  subjectId: z.string(),
  seq: z
    .number()
    .int()
    .nullable()
    .describe(
      'Per-organization sequence number shared across product entity types. Set to `null` on deletes without a tombstone and on a change delivered again after its row left the table.',
    ),
  stx: z.union([stxIdsSchema, z.null()]),
  actorId: z
    .string()
    .nullable()
    .describe('Actor ID recorded for the write. A client treats the row as its own echo only when this matches the signed-in user.'),
});

/** Clients fetch the changed rows separately. */
export const streamChangeSchema = z
  .object({
    action: z
      .enum([...activityActions, 'moveOut'] as const)
      .describe(
        'Type of change. `moveOut` indicates the row was reparented out of a channel readable by the subscriber and is no longer readable there.',
      ),
    productType: z.enum(appConfig.productEntityTypes),
    organizationId: z.string(),
    channelId: z.string().nullable().describe('Deepest ancestor channel entity ID for the changed rows, used to group unseen counts.'),
    path: z
      .string()
      .describe(
        "Slash-separated ancestor channel IDs (organization first) forming the rows' product path. Used to trigger a range fetch when a matching list is active.",
      ),
    rows: z
      .array(streamChangeRowSchema)
      .describe('Changed rows readable by the subscriber in commit order. Sequence values may have gaps because rows from other paths interleave.'),
    overflow: z
      .object({
        afterSeq: z.number().int().nullable(),
        untilSeq: z.number().int().nullable(),
        subjectIds: z
          .array(z.string())
          .nullable()
          .describe(
            `Row IDs in commit order when at most ${maxStreamChangeIds} rows changed, or \`null\` above that limit (triggering a list refetch for deletes or \`moveOut\`).`,
          ),
      })
      .nullable()
      .describe(
        'Present when more readable rows changed than a single frame can enumerate, leaving `rows` and `propagation` empty. Provides the sequence range to fetch for creates and updates, or `null` bounds for deletes and `moveOut`.',
      ),
    jitterWindow: z
      .number()
      .int()
      .nullable()
      .describe(
        'Server-suggested jitter window in milliseconds for background range fetches. Scales with channel audience and load, and is clamped by the client to its priority tier bounds.',
      ),
    propagation: propagationHintSchema.nullable().describe('Embedded-product propagation hint for cross-product cache invalidation.'),
  })
  .openapi('StreamChange', {
    description:
      'Live `change` event delivered on `/me/stream` listing changed product rows with their sequence values and write metadata, without row payloads. Clients fetch the updated rows through the regular API.',
    example: mockStreamChange(),
    'x-tags': schemaTags('stream', 'entities', 'cella'),
  });

export type StreamChange = z.infer<typeof streamChangeSchema>;

/** Ids only: a signal's handler reads what it shows through the regular API. */
export const streamSignalSchema = z
  .object({
    type: z
      .string()
      .describe('Registered signal type in `<module>.<past tense>` format (for example, `membership.changed` or `notification.created`).'),
    organizationId: z.string().nullable(),
    subjectId: z
      .string()
      .nullable()
      .describe('ID of the specific row targeted by the signal, or `null` when the signal applies to the entire organization.'),
    counter: z
      .number()
      .int()
      .optional()
      .describe(
        'Monotonic per-organization counter for a durable signal after this change, matching catchup values. Omitted on ephemeral signals, older CDC releases, and duplicate deliveries.',
      ),
    requestId: z
      .uuid()
      .optional()
      .describe('Request ID that produced the signal, matching its `X-Request-Id` response header. Omitted for background or system writes.'),
    jitterWindow: z
      .number()
      .int()
      .optional()
      .describe(
        'Server-suggested jitter window in milliseconds for organization-wide signals to stagger client refreshes. Omitted for narrower audiences.',
      ),
  })
  .openapi('StreamSignal', {
    description:
      'Live `signal` event delivered on `/me/stream` for non-product changes such as memberships or inbox items. Registered handlers refetch affected state through the regular API.',
    example: mockStreamSignal(),
    'x-tags': schemaTags('stream', 'entities', 'cella'),
  });

export type StreamSignal = z.infer<typeof streamSignalSchema>;

/** The last frame of a stream the server closes. */
export const streamErrorSchema = z
  .object({
    code: z
      .enum(['unauthorized', 'reconnect'])
      .describe('`unauthorized`: the session or its user is gone, and the next connect returns 401. `reconnect`: the session may still hold.'),
    message: z.string().describe('Why the server closed the stream, for the console.'),
  })
  .openapi('StreamError', {
    description:
      'Sent as an `error` event on `/me/stream` immediately before the server closes the stream. A client reconnects after its backoff on either code.',
    example: mockStreamError(),
    'x-tags': schemaTags('stream', 'entities', 'cella'),
  });

export type StreamErrorPayload = z.infer<typeof streamErrorSchema>;

const catchupLaneSchema = z.object({
  organizationId: validIdSchema,
  productType: z.enum(appConfig.productEntityTypes),
  cursor: z
    .number()
    .int()
    .min(0)
    .openapi({ description: 'Highest sequence value fully ingested by this lane, or `0` if no baseline is established yet.' }),
});

export type CatchupLane = z.infer<typeof catchupLaneSchema>;

/** Client-declared lanes, one per organization and product type, each evaluated after authorization. */
export const streamCatchupBodySchema = z.object({
  lanes: z
    .array(catchupLaneSchema)
    .max(2000)
    .optional()
    .openapi({ description: 'Client-declared sync lanes, each specifying an organization, product type, and cursor.' }),
});

const catchupOrganizationSchema = z.object({
  signals: z
    .record(z.string(), z.number().int())
    .openapi({ description: 'Monotonic counters keyed by signal type for comparison against locally stored values.' }),
  /** One hint per embedded product whose changes the host's cache must patch. */
  propagation: z.array(catchupPropagationHintSchema).optional(),
  jitterWindow: z.number().int().optional().openapi({
    description:
      'Jitter window in milliseconds for spreading catchup or new-generation refetches across online clients in this organization. When omitted or `0`, fetch immediately.',
  }),
});

export type CatchupOrganization = z.infer<typeof catchupOrganizationSchema>;

/** A declared lane the caller holds a read grant on. */
const catchupLaneResponseSchema = z.object({
  organizationId: z.string(),
  productType: z.enum(appConfig.productEntityTypes),
  frontier: z.number().int().optional().openapi({ description: 'Latest sequence value for this product type in the organization.' }),
  lastMoveSeq: z.number().int().optional().openapi({
    description:
      'Highest `seq` of a change that moved a row of this product type to another channel. Omitted when no row moved, and for a caller who reads the whole organization.',
  }),
});

/** Responds to client-declared lanes with each organization's signal counters and propagation hints. */
export const streamCatchupResponseSchema = z.object({
  organizations: z.record(z.string(), catchupOrganizationSchema).openapi({
    description: 'Per-organization catchup state containing signal counters, optional propagation hints, and optional jitter window.',
  }),
  lanes: z.array(catchupLaneResponseSchema).openapi({
    description: 'Frontier and last move of each declared lane the caller holds a read grant on. A declared lane without one is left out.',
  }),
  generation: z.number().int().openapi({
    description:
      'Sync counter generation. Clients holding a different generation must refetch synced data and reset lane cursors to the returned frontiers.',
  }),
});

export type StreamCatchupResponse = z.infer<typeof streamCatchupResponseSchema>;
