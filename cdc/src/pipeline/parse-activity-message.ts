import { and, eq } from 'drizzle-orm';
import { activityContextPrefix, securityEventPrefix } from 'shared/sync/replication';
import type { z } from 'zod';
import { securityEventMessageSchema, type WriteContext, writeContextSchema } from '#/modules/activities/activity-messages';
import { entityTables } from '#/tables';
import { cdcDb } from '../lib/db';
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

/** Whether the organization lies in the tenant: one tenant's history never holds another's organization. */
async function isOrganizationOfTenant(organizationId: string, tenantId: string): Promise<boolean> {
  const { organization } = entityTables;
  const [row] = await cdcDb
    .select({ id: organization.id })
    .from(organization)
    .where(and(eq(organization.id, organizationId), eq(organization.tenantId, tenantId)))
    .limit(1);
  return row !== undefined;
}

/**
 * The activity of a security event from its `securityEventPrefix` message, which names no row. Its `createdAt` is the
 * moment in the body: a second delivery has the same key and inserts nothing.
 * @returns null for a body that does not parse, or one that names an organization outside its tenant or a removed one.
 * @throws When the organization cannot be read: the subscription reads the message again.
 */
export async function parseSecurityEvent(content: Uint8Array): Promise<SecurityActivity | null> {
  const event = parseBody(securityEventPrefix, content, securityEventMessageSchema);
  if (!event) return null;
  if (event.organizationId && !(event.tenantId && (await isOrganizationOfTenant(event.organizationId, event.tenantId)))) {
    refuseMessage(securityEventPrefix, 'an organization outside its tenant');
    return null;
  }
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
