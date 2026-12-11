// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { yjsHttpChunkBytes, yjsMaxOutsideWriteIds } from '#/modules/yjs/helpers/yjs-log';
import { maxLength, productEntityTypeSchema, validIdSchema, validUuidSchema } from '#/schemas';

const base64urlLength = (bytes: number) => Math.ceil((bytes * 4) / 3);

/** A Yjs update or state vector in a JSON body: unpadded base64url. */
const yjsBytesSchema = z.base64url();

/** `yjsBytesSchema` in a request, bounded before the format check. */
const yjsBytesBodySchema = (max: number) => z.string().max(max).pipe(yjsBytesSchema).openapi({ format: 'base64url' });

const yjsDocumentSchema = z.object({ entityType: productEntityTypeSchema, entityId: validIdSchema });

export const yjsTokenQuerySchema = yjsDocumentSchema;

export const yjsTokenResponseSchema = z.object({ token: z.string() });

export const yjsPullBodySchema = yjsDocumentSchema.extend({
  /** About 8 bytes per client that ever edited the document; 256K characters hold some 24,000 of them. */
  stateVector: yjsBytesBodySchema(262_144).describe("The caller's state vector: the answer carries what it lacks"),
});

export const yjsPullResponseSchema = z.object({
  generation: z.uuid().describe("The document's generation: another one than the caller holds means the server reseeded it"),
  update: yjsBytesSchema.describe("What the caller's state vector lacks, as one Yjs update"),
  stateVector: yjsBytesSchema.describe("The server's state vector, so the caller can post what the server lacks"),
});

export const yjsPushBodySchema = yjsDocumentSchema.extend({
  generation: z.uuid().describe('The generation the update was made in'),
  update: yjsBytesBodySchema(base64urlLength(yjsHttpChunkBytes)).describe('One Yjs update of at most 512 KB'),
});

export const yjsPushResponseSchema = z.object({
  status: z.enum(['appended', 'empty']).describe('`appended` once the update is logged; `empty` when it carried nothing the document lacked'),
});

/** The body the relay posts to the internal materialize route, which is out of the spec. */
export const yjsMaterializeBodySchema = z.object({
  entityType: productEntityTypeSchema,
  entityId: validUuidSchema,
  tenantId: validIdSchema,
  organizationId: validUuidSchema,
  description: z.string().max(maxLength.html),
  /** The log's senders, newest first; the first who may still update the entity is credited with the write. */
  editors: z.array(validUuidSchema).min(1).max(50),
  /**
   * Outside writes merged into `description`, by id; another outside write of the document refuses the save (409).
   * Absent means none: a window that holds an outside write then gets 409.
   */
  outsideWriteIds: z.array(z.number().int()).max(yjsMaxOutsideWriteIds).default([]),
});

/** The materialize body as the route parses it: `outsideWriteIds` defaulted. */
export type YjsMaterializeBody = z.infer<typeof yjsMaterializeBodySchema>;

/** The materialize body as the relay sends it. */
export type YjsMaterializeRequest = z.input<typeof yjsMaterializeBodySchema>;
