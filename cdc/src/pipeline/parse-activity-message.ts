// review:unreviewed

import { actPrefix, provenancePrefix } from 'shared/sync/replication-constants';
import { parseJson } from 'shared/utils/parse-json';
import { z } from 'zod';
import { actMessageSchema, type WriteProvenance, writeProvenanceSchema } from '#/modules/activities/activity-messages';
import { nullChannelIdColumns } from '../lib/create-activity';
import { log } from '../lib/pino';
import type { Act } from '../types';

/** Drops and logs an invalid logical message without failing the subscription. */
export function dropMessage(prefix: string, reason: string): void {
  log.warn('A logical message was dropped', { prefix, reason });
}

function parseBody<T>(prefix: string, content: Uint8Array, schema: z.ZodType<T>): T | null {
  const body = parseJson(new TextDecoder().decode(content));
  if (body === undefined) {
    dropMessage(prefix, 'not JSON');
    return null;
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  dropMessage(prefix, parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; '));
  return null;
}

// Compatibility for APIs one release older sending `context` for `sourceDetails`; remove after rollout.
const withSourceDetails = (body: unknown) =>
  body && typeof body === 'object' && 'context' in body && !('sourceDetails' in body) ? { ...body, sourceDetails: body.context } : body;

// Compatibility for APIs one release older sending `category` for `kind`; remove after rollout.
const actBodySchema = z.preprocess((message) => {
  const body = withSourceDetails(message);
  return body && typeof body === 'object' && 'category' in body && !('kind' in body) ? { ...body, kind: body.category } : body;
}, actMessageSchema);

const writeProvenanceBodySchema = z.preprocess(withSourceDetails, writeProvenanceSchema);

/** Parses a `provenancePrefix` logical message; returns null if invalid. */
export const parseWriteProvenance = (content: Uint8Array): WriteProvenance | null => parseBody(provenancePrefix, content, writeProvenanceBodySchema);

/** Parses an act's logical message into an activity record; returns null if invalid. */
export function parseAct(content: Uint8Array): Act | null {
  const event = parseBody(actPrefix, content, actBodySchema);
  if (!event) return null;
  const { at, ...recorded } = event;
  return {
    ...nullChannelIdColumns,
    ...recorded,
    createdAt: at,
    action: null,
    tableName: null,
    changedFields: null,
    stx: null,
    changes: null,
  };
}
