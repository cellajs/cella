import type { SSEStreamingApi } from 'hono/streaming';
import {
  type Access,
  appConfig,
  type ChannelIdColumns,
  checkAccessPerActor,
  type EntityActionType,
  isUnpublishedDraft,
  productBindingOf,
  type RowToCheck,
  rowToCheckFrom,
} from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import { asRecord } from 'shared/utils/as-record';
import type { ActivityRow } from '#/lib/activity-bus';
import { buildMoveOut, buildStreamChange } from '#/modules/entities/stream/build-change';
import { sendToSubscribers } from '#/modules/entities/stream/helpers';
import { organizationTopic, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { log } from '#/utils/logger';

/** A user's stream: the user's signals on its user topic, changes and reader signals on its organizations' topics. */
export interface StreamSubscriber {
  id: string;
  stream: SSEStreamingApi;
  /** The subscriber's routing topic, e.g. `user:123`; `register` takes further topics. */
  topic?: string;
  userId: string;
  /** Ending this session closes the stream. */
  sessionId: string;
  organizationIds: Set<string>;
  isSystemAdmin: boolean;
  /** True when the address and a second factor allow system access, which the system role needs to apply. */
  systemAccessAllowed: boolean;
  memberships: MembershipBaseModel[];
}

/** The subscriber fields a read decision takes. */
export type SubscriberAccess = Pick<StreamSubscriber, 'userId' | 'isSystemAdmin' | 'memberships'>;

const channelColumns = appConfig.channelEntityTypes.map((channelType) => appConfig.entityIdColumnKeys[channelType]);

/** The event with every channel id column taken from the row: a moved row is judged where it is now. */
function rowScopedEvent(event: StreamProductEvent, rowData: PermissionRowData): StreamProductEvent {
  const overrides: Partial<ChannelIdColumns> = {};
  for (const columnKey of channelColumns) {
    if (columnKey in rowData) overrides[columnKey] = rowData[columnKey];
  }
  return { ...event, ...overrides, organizationId: rowData.organizationId };
}

/** Everything a row's read decision depends on except its author. */
function decisionKey(entityType: string, rowData: PermissionRowData): string {
  const place = channelColumns.filter((columnKey) => columnKey in rowData).map((columnKey) => [columnKey, rowData[columnKey]]);
  const column = productBindingOf(entityType)?.column;
  const host = column ? (asRecord(rowData)[column] ?? (column in rowData ? null : false)) : null;
  return JSON.stringify([place, isUnpublishedDraft(rowData), host]);
}

/** Null for an unpublished draft or a row without an ancestor id: no reader gets such a row. */
function rowToCheckOf(event: StreamProductEvent, row: PermissionRowData): RowToCheck | null {
  if (isUnpublishedDraft(row)) return null;

  const scoped = rowScopedEvent(event, row);
  try {
    return rowToCheckFrom(scoped.entityType, scoped, { id: row.id, createdBy: row.createdBy ?? undefined, fields: row });
  } catch {
    log.error('Malformed stream event: missing ancestor id', { entityType: scoped.entityType, subjectId: row.id });
    return null;
  }
}

/** Subscribers hold sessions, never an API key or access token: `scopes` stays null. */
function accessesOf(subscribers: readonly SubscriberAccess[]): Access[] {
  return subscribers.map(({ userId, isSystemAdmin, memberships }) => ({ actorId: userId, isSystemAdmin, bindings: memberships, scopes: null }));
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
 * Whether each subscriber may take `action` on a row: an invalid membership denies only its holder, a failed check all.
 * @returns One decision per subscriber, in their order.
 */
export function accessDecisions(subscribers: readonly SubscriberAccess[], action: EntityActionType, row: RowToCheck): boolean[] {
  return decide(accessesOf(subscribers), action, row);
}

/**
 * Whether each access may read one row of a product event.
 * @param row - The row's permission fields, or those it had before a move.
 * @returns One decision per access, in their order.
 */
function rowReadDecisions(accesses: Access[], event: StreamProductEvent, row: PermissionRowData): boolean[] {
  const toCheck = rowToCheckOf(event, row);
  if (!toCheck) return accesses.map(() => false);
  return decide(accesses, 'read', toCheck);
}

/** Whether one subscriber may read a row of a product event: a fan-out of one, in step with `readerFrames`. */
export function canReceiveProductEvent(subscriber: SubscriberAccess, event: StreamProductEvent, row: PermissionRowData): boolean {
  return rowReadDecisions(accessesOf([subscriber]), event, row)[0];
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const value = map.get(key) ?? create();
  map.set(key, value);
  return value;
}

/**
 * Groups a product event's rows, in event order, into frames for the subscribers who read exactly those rows.
 * Rows of one `decisionKey` share a decision made without the author, taken again for the author's subscribers:
 * correct only while `own` alone reads authors.
 */
export function readerFrames<S extends SubscriberAccess>(
  subscribers: readonly S[],
  event: StreamProductEvent,
): { rows: ActivityRow[]; readers: S[] }[] {
  const accesses = accessesOf(subscribers);
  const byKey = new Map<string, { allowed: boolean[]; byAuthor: Map<number, boolean> }>();
  const classOf = event.rows.map(({ rowData }) =>
    getOrCreate(byKey, decisionKey(event.entityType, rowData), () => ({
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

/** Tells the streams of a product event's organization the rows each may read. */
export async function dispatchChange(event: StreamProductEvent): Promise<void> {
  const subscribers = streamSubscriberManager.getByTopic(organizationTopic(event.organizationId));
  if (subscribers.length === 0) return;

  // A create or update row without seq is a redelivery whose row has since left its table: no reader can fetch it.
  const fetchable = event.action === 'delete' ? event.rows : event.rows.filter(({ seq }) => seq !== undefined);
  await Promise.all(
    readerFrames(subscribers, { ...event, rows: fetchable }).map(({ rows, readers }) => {
      log.trace('Dispatching stream change', { action: event.action, rowCount: rows.length, subscriberCount: readers.length });
      return sendToSubscribers(readers, { event: 'change', data: buildStreamChange(event, rows) });
    }),
  );
}

/**
 * Sends a subscriber who lost read access to moved rows one `moveOut` frame of those rows.
 * @param event - A product update; each of its rows that moved carries `movedFrom`.
 */
export async function dispatchMoveOuts(event: StreamProductEvent): Promise<void> {
  const moved = event.rows.filter((row): row is ActivityRow & { movedFrom: PermissionRowData } => !!row.movedFrom);
  if (moved.length === 0) return;

  const subscribers = streamSubscriberManager.getByTopic(organizationTopic(event.organizationId));
  if (subscribers.length === 0) return;

  // Per subscriber, the positions in `moved` of the rows it lost.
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
