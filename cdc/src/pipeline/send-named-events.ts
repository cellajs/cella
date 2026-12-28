// review:unreviewed

import { logs } from '@opentelemetry/api';
import { and, eq, inArray } from 'drizzle-orm';
import { chunks } from 'shared/utils/chunks';
import { actorsTable } from '#/modules/actors/actors-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { cdcDb } from '../lib/db';
import { log } from '../lib/pino';
import type { Act, PendingChange } from '../types';
import { actEventsOf, changeEventsOf, type ExportFacts, eventRecordOf, type ListedEvent } from './export-changes';

/** Ids per read: one parameter each. */
const readChunkSize = 5000;

// Bound at import to the provider `otel.start()` sets later.
const monitor = logs.getLogger('named-events');

/** The kinds of the events' tenants, and which of their ids belong to a user, not a service account. */
async function readFacts(events: ListedEvent[]): Promise<ExportFacts> {
  const organizationIds = [...new Set(events.flatMap(({ activity }) => activity.organizationId ?? []))];
  const namedIds = [...new Set(events.flatMap(({ event }) => event.userId ?? []))];
  const tenantKinds = new Map<string, string>();
  for (const ids of chunks(organizationIds, readChunkSize)) {
    const rows = await cdcDb.select({ id: tenantsTable.id, kind: tenantsTable.kind }).from(tenantsTable).where(inArray(tenantsTable.id, ids));
    for (const { id, kind } of rows) tenantKinds.set(id, kind);
  }
  const userIds = new Set<string>();
  for (const ids of chunks(namedIds, readChunkSize)) {
    const rows = await cdcDb
      .select({ id: actorsTable.id })
      .from(actorsTable)
      .where(and(inArray(actorsTable.id, ids), eq(actorsTable.kind, 'user')));
    for (const { id } of rows) userIds.add(id);
  }
  return { tenantKinds, userIds };
}

/**
 * Sends a monitor one record per change and act on the list (`exportedChanges`), after the transaction that
 * recorded them committed. Never throws: records it cannot send are dropped with a warning.
 * @param changes - The changes the flush recorded for the first time; a redelivered change is sent no second time.
 * @param acts - The acts the flush recorded for the first time, alike.
 */
export async function sendNamedEvents(changes: PendingChange[], acts: Act[]): Promise<void> {
  try {
    const events = [...changeEventsOf(changes.map(({ result }) => result)), ...actEventsOf(acts)];
    if (events.length === 0) return;
    const facts = await readFacts(events);
    for (const event of events) monitor.emit(eventRecordOf(event, facts));
  } catch (err) {
    log.warn('Named events not sent', { changeCount: changes.length, actCount: acts.length, err });
  }
}
