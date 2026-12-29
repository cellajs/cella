// review:unreviewed

import { and, eq, inArray } from 'drizzle-orm';
import { namedEventRecord } from 'shared/telemetry/named-event-record';
import { chunks } from 'shared/utils/chunks';
import { actorsTable } from '#/modules/actors/actors-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { cdcDb } from '../lib/db';
import { log } from '../lib/pino';
import { otel } from '../lib/tracing';
import type { Act, PendingChange } from '../types';
import { actEventsOf, changeEventsOf, type ExportFacts, eventRecordOf, type ListedEvent } from './export-changes';

/** Ids per read: one parameter each. */
const readChunkSize = 5000;

// From CDC's own SDK: the global provider belongs to the API when its process hosts CDC.
const monitor = otel.loggerProvider.getLogger('named-events');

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
 * Sends a monitor a `sync.rebuilt` event for each rebuilt organization, or one without an organization when every one
 * was, split by the rebuild's reason. No tenant kind is read: a monitor counts the rebuild of any tenant.
 */
export function sendRebuiltEvents(reason: string, organizationIds: string[] | null): void {
  for (const organizationId of organizationIds ?? [null]) {
    const ids = { tenantKind: null, organizationId, userId: null, requestId: null };
    monitor.emit(namedEventRecord({ type: 'sync.rebuilt', split: { key: 'reason', value: reason }, ids }));
  }
}
