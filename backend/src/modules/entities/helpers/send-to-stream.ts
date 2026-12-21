// review:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import {
  type Access,
  appConfig,
  type ChannelIdColumns,
  checkAccessPerActor,
  type EntityActionType,
  isUnpublishedDraft,
  type RowToCheck,
  rowToCheckFrom,
} from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import type { ActivityRow } from '#/lib/activity-bus';
import { buildMoveOut, buildStreamChange } from '#/modules/entities/stream/build-change';
import { sendToSubscribers } from '#/modules/entities/stream/frames';
import { organizationTopic, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import type { MembershipBase } from '#/modules/memberships/helpers/select';
import { log } from '#/utils/logger';

/** Active SSE subscriber receiving personal signals on its user topic and changes/reader signals on org topics. */
export interface StreamSubscriber {
  id: string;
  stream: SSEStreamingApi;
  /** Primary routing topic (e.g. `user:123`); additional topics are passed to `register`. */
  topic?: string;
  userId: string;
  /** Session id whose revocation closes this stream. */
  sessionId: string;
  organizationIds: Set<string>;
  memberships: MembershipBase[];
}

/** Minimal subscriber fields needed for permission checks. */
export type SubscriberAccess = Pick<StreamSubscriber, 'userId' | 'memberships'>;

const channelColumns = appConfig.channelEntityTypes.map((channelType) => appConfig.entityIdColumnKeys[channelType]);

// Overlay channel id columns from `rowData` so moved rows are evaluated at their current location.
function eventAtRowHome(event: StreamProductEvent, rowData: PermissionRowData): StreamProductEvent {
  const overrides: Partial<ChannelIdColumns> = {};
  for (const columnKey of channelColumns) {
    if (columnKey in rowData) overrides[columnKey] = rowData[columnKey];
  }
  return { ...event, ...overrides, organizationId: rowData.organizationId };
}

// Cache key covering all permission inputs except `createdBy`.
function decisionKey(rowData: PermissionRowData): string {
  const place = channelColumns.filter((columnKey) => columnKey in rowData).map((columnKey) => [columnKey, rowData[columnKey]]);
  return JSON.stringify([place, isUnpublishedDraft(rowData)]);
}

// Returns null for unpublished drafts or rows missing a required ancestor id.
function rowToCheckOf(event: StreamProductEvent, row: PermissionRowData): RowToCheck | null {
  if (isUnpublishedDraft(row)) return null;

  const scoped = eventAtRowHome(event, row);
  try {
    return rowToCheckFrom(scoped.entityType, scoped, { id: row.id, createdBy: row.createdBy ?? undefined, fields: row });
  } catch {
    log.error('Malformed stream event: missing ancestor id', { entityType: scoped.entityType, subjectId: row.id });
    return null;
  }
}

// SSE subscribers always use sessions (never API keys or access tokens); `scopes` is always null.
function accessesOf(subscribers: readonly SubscriberAccess[]): Access[] {
  return subscribers.map(({ userId, memberships }) => ({ actorId: userId, bindings: memberships, scopes: null }));
}

function decide(accesses: Access[], action: EntityActionType, row: RowToCheck): boolean[] {
  try {
    return checkAccessPerActor(accesses, action, row);
  } catch {
    log.error('Stream access decision failed; denying all', { entityType: row.entityType, subjectId: row.id, action });
    return accesses.map(() => false);
  }
}

/**
 * Evaluates `action` permission on `row` for each subscriber; invalid memberships deny only that subscriber, and errors deny all.
 * @returns Decisions aligned with `subscribers`.
 */
export function accessDecisions(subscribers: readonly SubscriberAccess[], action: EntityActionType, row: RowToCheck): boolean[] {
  return decide(accessesOf(subscribers), action, row);
}

// Evaluates read access on one product event row (or its pre-move `movedFrom` snapshot) for each access.
function rowReadDecisions(accesses: Access[], event: StreamProductEvent, row: PermissionRowData): boolean[] {
  const toCheck = rowToCheckOf(event, row);
  if (!toCheck) return accesses.map(() => false);
  return decide(accesses, 'read', toCheck);
}

/** Returns true if a single subscriber can read `row` from `event`. */
export function canReceiveProductEvent(subscriber: SubscriberAccess, event: StreamProductEvent, row: PermissionRowData): boolean {
  return rowReadDecisions(accessesOf([subscriber]), event, row)[0];
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const value = map.get(key) ?? create();
  map.set(key, value);
  return value;
}

/**
 * Groups event rows (in order) into shared frames by identical subscriber read sets.
 * Shares non-author decisions per `decisionKey` and re-evaluates only for matching authors (valid while `own` is the only author rule).
 */
export function readerFrames<S extends SubscriberAccess>(
  subscribers: readonly S[],
  event: StreamProductEvent,
): { rows: ActivityRow[]; readers: S[] }[] {
  const accesses = accessesOf(subscribers);
  const byKey = new Map<string, { allowed: boolean[]; byAuthor: Map<number, boolean> }>();
  const classOf = event.rows.map(({ rowData }) =>
    getOrCreate(byKey, decisionKey(rowData), () => ({
      allowed: rowReadDecisions(accesses, event, { ...rowData, createdBy: null }),
      byAuthor: new Map(),
    })),
  );
  const classes = [...byKey.values()];
  const authors = new Set(event.rows.map(({ rowData }) => rowData.createdBy));

  const frames = new Map<string, { rows: ActivityRow[]; readers: S[] }>();
  for (const [index, subscriber] of subscribers.entries()) {
    const reads = ({ rowData }: ActivityRow, at: number): boolean => {
      const { allowed, byAuthor } = classOf[at];
      if (allowed[index] || rowData.createdBy !== subscriber.userId) return allowed[index];
      return getOrCreate(byAuthor, index, () => rowReadDecisions([accesses[index]], event, rowData)[0]);
    };
    const signature = authors.has(subscriber.userId) ? `author:${index}` : classes.map(({ allowed }) => (allowed[index] ? '1' : '0')).join('');
    const frame = getOrCreate(frames, signature, () => ({ rows: event.rows.filter(reads), readers: [] }));
    frame.readers.push(subscriber);
  }
  return [...frames.values()].filter(({ rows }) => rows.length > 0);
}

/** Broadcasts readable rows from a product event to subscribers in its organization. */
export async function sendChange(event: StreamProductEvent): Promise<void> {
  const subscribers = streamSubscriberManager.getByTopic(organizationTopic(event.organizationId));
  if (subscribers.length === 0) return;

  // Skip create/update rows without `seq` (redeliveries of deleted rows that clients cannot fetch).
  const fetchable = event.action === 'delete' ? event.rows : event.rows.filter(({ seq }) => seq !== undefined);
  await Promise.all(
    readerFrames(subscribers, { ...event, rows: fetchable }).map(({ rows, readers }) => {
      log.trace('Sending stream change', { action: event.action, rowCount: rows.length, subscriberCount: readers.length });
      return sendToSubscribers(readers, { event: 'change', data: buildStreamChange(event, rows) });
    }),
  );
}

/**
 * Sends a `moveOut` frame to subscribers who lost read access to moved rows.
 * @param event - Product update event where moved rows include `movedFrom`.
 */
export async function sendMoveOuts(event: StreamProductEvent): Promise<void> {
  const moved = event.rows.filter((row): row is ActivityRow & { movedFrom: PermissionRowData } => !!row.movedFrom);
  if (moved.length === 0) return;

  const subscribers = streamSubscriberManager.getByTopic(organizationTopic(event.organizationId));
  if (subscribers.length === 0) return;

  // Indices into `moved` for rows each subscriber lost read access to.
  const accesses = accessesOf(subscribers);
  const lost: number[][] = subscribers.map(() => []);
  for (const [at, { rowData, movedFrom }] of moved.entries()) {
    const canReadOld = rowReadDecisions(accesses, event, movedFrom);
    const canReadNew = rowReadDecisions(accesses, event, rowData);
    for (const index of subscribers.keys()) if (canReadOld[index] && !canReadNew[index]) lost[index].push(at);
  }

  const losers = subscribers.flatMap((subscriber, index) => (lost[index].length > 0 ? [{ subscriber, rows: lost[index] }] : []));
  await Promise.all(
    [...Map.groupBy(losers, ({ rows }) => rows.join()).values()].map((readers) => {
      const rows = readers[0].rows.map((at) => moved[at]);
      const recipients = readers.map(({ subscriber }) => subscriber);
      return sendToSubscribers(recipients, { event: 'change', data: buildMoveOut(event, rows) });
    }),
  );
}
