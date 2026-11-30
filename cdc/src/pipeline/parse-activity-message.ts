import { activityContextPrefix, securityEventPrefix } from 'shared/utils/worker-env';
import type { z } from 'zod';
import { securityEventMessageSchema, type WriteContext, writeContextSchema } from '#/modules/activities/activity-messages';
import { log } from '../lib/pino';
import { metrics } from '../services/cdc-metrics';
import { nullChannelIds } from '../services/create-activity';
import type { SecurityActivity } from '../types';

/**
 * Drops a logical message the worker cannot record, with a count and a warning. Anyone who runs SQL as the API's role
 * can emit one, and a message that threw would end the subscription, which reads the same message again.
 */
export function refuseMessage(prefix: string, reason: string): void {
  metrics.refusedMessages += 1;
  log.warn('A logical message was refused', { prefix, reason });
}

/** The body of a message as its schema reads it; null, once refused, for text that is no JSON or does not parse. */
function parseBody<T>(prefix: string, content: Uint8Array, schema: z.ZodType<T>): T | null {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(content));
  } catch {
    refuseMessage(prefix, 'not JSON');
    return null;
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  refuseMessage(prefix, parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; '));
  return null;
}

/** The context of a write from its `activityContextPrefix` message; null for a body that does not parse. */
export const parseWriteContext = (content: Uint8Array): WriteContext | null => parseBody(activityContextPrefix, content, writeContextSchema);

/**
 * The activity of a security event from its `securityEventPrefix` message, which names no row. Its `createdAt` is the
 * moment in the body: a second delivery has the same key and inserts nothing.
 * @returns null for a body that does not parse.
 */
export function parseSecurityEvent(content: Uint8Array): SecurityActivity | null {
  const event = parseBody(securityEventPrefix, content, securityEventMessageSchema);
  if (!event) return null;
  const { at, ...recorded } = event;
  return {
    ...nullChannelIds,
    ...recorded,
    createdAt: at,
    action: null,
    tableName: null,
    changedFields: null,
    stx: null,
    changes: null,
  };
}
