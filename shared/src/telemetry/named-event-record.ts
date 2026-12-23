// review:unreviewed

import { type Attributes, type Context, type LogRecord, SeverityNumber } from '@opentelemetry/api';

/** The ids a named event holds, null for one it has none of. Never an email address, a name or an IP address. */
export interface NamedEventIds {
  tenantId: string | null;
  /** The tenant's kind, by which a monitor counts the events of a live tenant alone. */
  tenantKind: string | null;
  organizationId: string | null;
  userId: string | null;
  requestId: string | null;
}

export interface NamedEvent {
  /** `<subject>.<verb>`: the record's event name and its body. */
  type: string;
  /** The detail a count splits by, whose key `event.split_by` holds; a null value leaves the detail out. */
  split: { key: string; value: string | null };
  ids: NamedEventIds;
  /** When it happened, epoch ms; a mail or a job outcome leaves it out and takes the moment of the emit. */
  at?: number;
  /** The trace the record links to; a mail or a job outcome leaves it out and takes the active context. */
  context?: Context;
}

/** The log record of a named event: a monitor counts it by its event name, its split value and its ids. */
export function namedEventRecord({ type, split, ids, at, context }: NamedEvent): LogRecord {
  const { tenantId, tenantKind, organizationId, userId, requestId } = ids;
  const named = {
    [split.key]: split.value,
    'tenant.id': tenantId,
    'tenant.kind': tenantKind,
    'organization.id': organizationId,
    'user.id': userId,
    'request.id': requestId,
  };
  const attributes: Attributes = { 'event.split_by': split.key };
  for (const [key, value] of Object.entries(named)) if (value !== null) attributes[key] = value;
  return { eventName: type, body: type, severityNumber: SeverityNumber.INFO, severityText: 'info', timestamp: at, attributes, context };
}
