// review:unreviewed

import { z } from '@hono/zod-openapi';
import { yjsHttpChunkBytes } from 'shared/documents/yjs-protocol';
import { yjsMaxOutsideWriteIds } from '#/modules/yjs/helpers/yjs-log';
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
  stateVector: yjsBytesBodySchema(262_144).describe('Caller Yjs state vector; the response returns updates missing from it.'),
});

export const yjsPullResponseSchema = z.object({
  seedId: z.uuid().describe('Document seed ID; a mismatch with the caller value indicates the server reseeded the document.'),
  update: yjsBytesSchema.describe('Single Yjs update containing changes missing from the caller state vector.'),
  stateVector: yjsBytesSchema.describe('Server Yjs state vector used by the caller to compute updates to push.'),
});

export const yjsPushBodySchema = yjsDocumentSchema.extend({
  seedId: z.uuid().describe('Document seed ID under which this update was created.'),
  update: yjsBytesBodySchema(base64urlLength(yjsHttpChunkBytes)).describe('Single Yjs update up to 512 KB.'),
});

export const yjsPushResponseSchema = z.object({
  status: z.enum(['appended', 'empty']).describe('`appended` if the update was logged, or `empty` if it contained no new changes for the document.'),
});

/** The body the relay posts to the internal materialize route, which is out of the spec. */
export const yjsMaterializeBodySchema = z.object({
  entityType: productEntityTypeSchema,
  entityId: validUuidSchema,
  organizationId: validUuidSchema,
  description: z.string().max(maxLength.html),
  /** The log's senders, newest first; the first who may still update the entity is credited with the write. */
  editors: z.array(validUuidSchema).min(1).max(50),
  /** When the log took the newest of the editors' updates: `description` counts as edited then. */
  editedAt: z.iso.datetime(),
  /** Outside write ids merged into `description` (default empty); any unmerged outside write rejects the request with 409. */
  outsideWriteIds: z.array(z.number().int()).max(yjsMaxOutsideWriteIds).default([]),
});

/** The materialize body as the route parses it: `outsideWriteIds` defaulted. */
export type YjsMaterializeBody = z.infer<typeof yjsMaterializeBodySchema>;

/** The materialize body as the relay sends it. */
export type YjsMaterializeRequest = z.input<typeof yjsMaterializeBodySchema>;
