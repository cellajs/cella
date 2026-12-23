// review:unreviewed

import { type LogRecord, logs } from '@opentelemetry/api';
import { and, eq, inArray } from 'drizzle-orm';
import { chunks } from 'shared/utils/chunks';
import { actorsTable } from '#/modules/actors/actors-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { cdcDb } from '../lib/db';
import { log } from '../lib/pino';
import { otel } from '../lib/tracing';
import type { PendingChange, SecurityActivity } from '../types';
import { changeEventsOf, type ExportFacts, eventRecordOf, type ListedEvent, securityEventsOf } from './export-changes';

/** Records per flush: under half the batch processor's queue, which drops a record past 2,048 and logs nothing. */
const chunkSize = 1000;

/** How long a chunk waits for the flush before it, once per flush; past that, the rest of its burst is dropped. */
const flushWaitMs = 2000;

/** Ids per read: one parameter each. */
const readChunkSize = 5000;

// Bound at import to the provider `otel.start()` sets later.
const monitor = logs.getLogger('named-events');

/** Records emitted since the last flush started: at most `chunkSize`. */
let queued = 0;

/** The last flush started; it never rejects. */
let lastFlush: Promise<void> = Promise.resolve();

/** A flush a chunk waited for in vain: a later chunk does not wait for it again. */
let stalledFlush: Promise<void> | undefined;

async function settlesWithin(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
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

/** Emits `records` a chunk at a time, and starts a flush before a chunk the queue would not hold beside the last. */
async function emitInChunks(records: LogRecord[]) {
  let emitted = 0;
  for (const chunk of chunks(records, chunkSize)) {
    if (queued + chunk.length > chunkSize) {
      if (!(await settlesWithin(lastFlush, lastFlush === stalledFlush ? 0 : flushWaitMs))) {
        stalledFlush = lastFlush;
        log.warn('Named events dropped: the flush before them did not finish', { dropped: records.length - emitted });
        return;
      }
      queued = 0;
      lastFlush = otel.forceFlush().catch((err) => log.warn('Named events flush failed', { err }));
    }
    for (const record of chunk) monitor.emit(record);
    queued += chunk.length;
    emitted += chunk.length;
  }
}

/**
 * Sends a monitor one record per change and security event on the list (`exportedChanges`), after the transaction that
 * recorded them committed. Never throws: a record it cannot send is dropped, and a warning counts it.
 * @param changes - The changes the flush recorded for the first time; a redelivered change is sent no second time.
 * @param securityEvents - The security events the flush recorded for the first time, alike.
 */
export async function sendNamedEvents(changes: PendingChange[], securityEvents: SecurityActivity[]): Promise<void> {
  const events = [...changeEventsOf(changes.map(({ result }) => result)), ...securityEventsOf(securityEvents)];
  if (events.length === 0) return;
  try {
    const facts = await readFacts(events);
    await emitInChunks(events.map((event) => eventRecordOf(event, facts)));
  } catch (err) {
    log.warn('Named events not sent', { count: events.length, err });
  }
}
