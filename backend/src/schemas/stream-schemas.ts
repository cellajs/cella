// review:unreviewed

import { z } from '@hono/zod-openapi';
import { activityActions } from 'shared';
import { schemaTags } from '#/core/schema-tags';
import { productEntityTypeSchema, validIdSchema } from '#/schemas/common-schemas';
import { mockStreamChange, mockStreamError, mockStreamPing, mockStreamSignal } from '#/schemas/stream-mocks';

/** One changed row of a stream change frame; clients fetch row content separately. */
const streamChangeRowSchema = z.object({
  subjectId: z.string(),
  seq: z
    .number()
    .int()
    .nullable()
    .describe(
      'Per-organization sequence number shared across product entity types. Set to `null` when no row is left to fetch: a delete without a tombstone, a `moveOut`, and a change delivered again after its row left the table.',
    ),
});

/** Clients fetch the changed rows separately. */
export const streamChangeSchema = z
  .object({
    action: z
      .enum([...activityActions, 'moveOut'] as const)
      .describe(
        'Type of change. `moveOut` indicates the row was reparented out of a channel readable by the subscriber and is no longer readable there.',
      ),
    productType: productEntityTypeSchema,
    organizationId: z.string(),
    channelId: z.string().nullable().describe('Deepest ancestor channel entity ID for the changed rows, used to group unseen counts.'),
    path: z
      .string()
      .describe(
        "Slash-separated ancestor channel IDs (organization first) forming the rows' product path. Used to trigger a range fetch when a matching list is active.",
      ),
    range: z
      .object({
        afterSeq: z.number().int().describe('One below the lowest `seq` of the changed rows.'),
        untilSeq: z.number().int().describe('Highest `seq` of the changed rows.'),
      })
      .nullable()
      .describe(
        'Bounds of a range fetch that returns the changed rows. `null` when no changed row has a `seq`, and when `rows` is `null` and one of them has none.',
      ),
    rows: z
      .array(streamChangeRowSchema)
      .nullable()
      .describe(
        'Changed rows readable by the subscriber in commit order. Sequence values may have gaps because rows from other paths interleave. `null` when more rows changed than one frame lists: the client fetches the range, or reads the lane again when there is none.',
      ),
    jitterWindow: z
      .number()
      .int()
      .describe(
        'Server-suggested jitter window in milliseconds, 20 per open stream that gets the frame, scaled by load. A client spreads a background range fetch over it, clamped to its priority tier bounds, and reads a lane again no sooner than about a tenth of it after its last read.',
      ),
  })
  .openapi('StreamChange', {
    description:
      'Live `change` event delivered on `/me/stream` listing changed product rows with their sequence values, without row payloads. Clients fetch the range of changed rows through the regular API.',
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
    organizationId: z
      .string()
      .optional()
      .describe('ID of the organization the signal is about. Omitted for a signal about the user alone, such as `notification.read`.'),
    subjectId: z
      .string()
      .optional()
      .describe('ID of the specific row targeted by the signal. Omitted when the signal applies to a channel or the entire organization.'),
    channelId: z
      .string()
      .optional()
      .describe('ID of the channel whose members or invitations changed. Omitted when the signal identifies a row or covers the organization.'),
    requestId: z
      .uuid()
      .optional()
      .describe('Request ID that produced the signal, matching its `X-Request-Id` response header. Omitted for background or system writes.'),
    jitterWindow: z
      .number()
      .int()
      .optional()
      .describe(
        'Server-suggested jitter window in milliseconds to stagger client refreshes, scaled by the number of open streams the signal goes to. Omitted for a signal to one user.',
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

/** The keepalive of an open stream, with what a client needs to know while nothing changes. */
export const streamPingSchema = z
  .object({
    cdcAway: z.boolean().describe('`true` while CDC has not read for a minute: no change arrives, and a client refetches by stale time.'),
    reconnectSpreadMs: z
      .number()
      .int()
      .describe('How wide a client spreads its reconnect when the stream ends, in milliseconds. Scales with the open streams of the process.'),
  })
  .openapi('StreamPing', {
    description:
      'Sent as a `ping` event on `/me/stream` when the stream opens and at a fixed interval after. A client treats a stream without events as ended.',
    example: mockStreamPing(),
    'x-tags': schemaTags('stream', 'entities', 'cella'),
  });

export type StreamPing = z.infer<typeof streamPingSchema>;

const catchupLaneSchema = z.object({
  organizationId: validIdSchema,
  productType: productEntityTypeSchema,
  cursor: z
    .number()
    .int()
    .min(0)
    .openapi({ description: 'Highest sequence value fully ingested by this lane, or `0` if no baseline is established yet.' }),
});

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
  generation: z.number().int().openapi({
    description:
      "Number of the last rebuild of the organization's sync counters, `0` without one. Clients holding a different number must refetch the organization's synced data and reset its lane cursors to the returned frontiers.",
  }),
  jitterWindow: z.number().int().openapi({
    description:
      'Jitter window in milliseconds for spreading catchup or new-generation refetches across online clients in this organization. When `0`, fetch immediately.',
  }),
});

/** A declared lane the caller holds a read grant on. */
const catchupLaneResponseSchema = z.object({
  organizationId: z.string(),
  productType: productEntityTypeSchema,
  frontier: z.number().int().optional().openapi({ description: 'Latest sequence value for this product type in the organization.' }),
  lastMoveSeq: z.number().int().optional().openapi({
    description:
      'Highest `seq` of a change that moved a row of this product type to another channel. Omitted when no row moved, and for a caller who reads the whole organization.',
  }),
});

/** Responds to client-declared lanes with each organization's signal counters and sync counter generation. */
export const streamCatchupResponseSchema = z.object({
  organizations: z.record(z.string(), catchupOrganizationSchema).openapi({
    description: 'Per-organization catchup state containing signal counters, the sync counter generation and the jitter window.',
  }),
  lanes: z.array(catchupLaneResponseSchema).openapi({
    description: 'Frontier and last move of each declared lane the caller holds a read grant on. A declared lane without one is left out.',
  }),
});

export type StreamCatchupResponse = z.infer<typeof streamCatchupResponseSchema>;
