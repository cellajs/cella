// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { provenancePrefix, securityEventPrefix } from 'shared/sync/replication';
import { parseJson } from 'shared/utils/parse-json';
import { z } from 'zod';
import { securityEventMessageSchema, type WriteProvenance, writeProvenanceSchema } from '#/modules/activities/activity-messages';
import { entityTables } from '#/tables';
import { metrics } from '../lib/cdc-metrics';
import { nullChannelIdColumns } from '../lib/create-activity';
import { cdcDb } from '../lib/db';
import { log } from '../lib/pino';
import type { SecurityActivity } from '../types';

/** Drops, counts and logs a message CDC cannot record: a throw would end the subscription and read the message again. */
export function dropMessage(prefix: string, reason: string): void {
  metrics.droppedMessages += 1;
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

// An API one release older names the source details `context`: drop this once every running API sends `sourceDetails`.
const withSourceDetails = (body: unknown) =>
  body && typeof body === 'object' && 'context' in body && !('sourceDetails' in body) ? { ...body, sourceDetails: body.context } : body;

// An API one release older names the kind `category`: drop this once every running API sends `kind`.
const securityEventBodySchema = z.preprocess((message) => {
  const body = withSourceDetails(message);
  return body && typeof body === 'object' && 'category' in body && !('kind' in body) ? { ...body, kind: body.category } : body;
}, securityEventMessageSchema);

const writeProvenanceBodySchema = z.preprocess(withSourceDetails, writeProvenanceSchema);

/** The provenance of a write from its `provenancePrefix` message; null for a body that does not parse. */
export const parseWriteProvenance = (content: Uint8Array): WriteProvenance | null => parseBody(provenancePrefix, content, writeProvenanceBodySchema);

/** One tenant's history never holds another tenant's organization. */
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
 * A security event's activity, dated by its body: a redelivery has the same id and inserts nothing.
 * @returns null for a body that does not parse, or one that names an organization outside its tenant or a removed one.
 * @throws When the organization cannot be read: the subscription reads the message again.
 */
export async function parseSecurityEvent(content: Uint8Array): Promise<SecurityActivity | null> {
  const event = parseBody(securityEventPrefix, content, securityEventBodySchema);
  if (!event) return null;
  if (event.organizationId && !(event.tenantId && (await isOrganizationOfTenant(event.organizationId, event.tenantId)))) {
    dropMessage(securityEventPrefix, 'an organization outside its tenant');
    return null;
  }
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
