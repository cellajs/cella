// review:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import {
  type Access,
  checkAccessPerActor,
  type EntityActionType,
  isUnpublishedDraft,
  type ProductEntityType,
  type RowToCheck,
  rowToCheckFrom,
  sessionAccess,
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

// SSE subscribers always use sessions (never API keys or access tokens).
function accessesOf(subscribers: readonly SubscriberAccess[]): Access[] {
  return subscribers.map(({ userId, memberships }) => sessionAccess(userId, memberships));
}

/**
 * Evaluates `action` permission on `row` for each subscriber; invalid memberships deny only that subscriber, and errors deny all.
 * @returns Decisions aligned with `subscribers`.
 */
export function accessDecisions(subscribers: readonly SubscriberAccess[], action: EntityActionType, row: RowToCheck): boolean[] {
  const accesses = accessesOf(subscribers);
  try {
    return checkAccessPerActor(accesses, action, row);
  } catch {
    log.error('Stream access decision failed; denying all', { entityType: row.entityType, subjectId: row.id, action });
    return accesses.map(() => false);
  }
}

/**
 * Whether each access may read a product row; an unpublished draft reaches no stream, its author's included.
 * @throws When the row cannot be checked: the caller's send fails, and the organization's streams close.
 */
function rowReadDecisions(accesses: Access[], entityType: ProductEntityType, row: PermissionRowData): boolean[] {
  if (isUnpublishedDraft(row)) return accesses.map(() => false);
  return checkAccessPerActor(accesses, 'read', rowToCheckFrom(entityType, row, { id: row.id, createdBy: row.createdBy ?? undefined, fields: row }));
}

/** Returns true if a single subscriber can read `row` from `event`. */
export function canReceiveProductEvent(subscriber: SubscriberAccess, event: StreamProductEvent, row: PermissionRowData): boolean {
  return rowReadDecisions(accessesOf([subscriber]), event.entityType, row)[0];
}

/**
 * The rows of one event each subscriber may read, drafts left out: all of them, or an author's own rows, or none.
 * One decision covers every row because they share their channel ids, and `own` is the only condition on a row a session meets.
 */
export function readerFrames<S extends SubscriberAccess>(
  subscribers: readonly S[],
  event: StreamProductEvent,
): { rows: ActivityRow[]; readers: S[] }[] {
  const rows = event.rows.filter(({ rowData }) => !isUnpublishedDraft(rowData));
  if (rows.length === 0) return [];

  const accesses = accessesOf(subscribers);
  const readsAll = rowReadDecisions(accesses, event.entityType, { ...rows[0].rowData, createdBy: null });
  const rowsByAuthor = Map.groupBy(rows, ({ rowData }) => rowData.createdBy);

  const frames = [{ rows, readers: subscribers.filter((_, index) => readsAll[index]) }];
  for (const [index, subscriber] of subscribers.entries()) {
    const ownRows = readsAll[index] ? undefined : rowsByAuthor.get(subscriber.userId);
    if (ownRows && rowReadDecisions([accesses[index]], event.entityType, ownRows[0].rowData)[0])
      frames.push({ rows: ownRows, readers: [subscriber] });
  }
  return frames;
}

/** Broadcasts readable rows from a product event to subscribers in its organization. */
export async function sendChange(event: StreamProductEvent): Promise<void> {
  const subscribers = streamSubscriberManager.getByTopic(organizationTopic(event.organizationId));
  if (subscribers.length === 0) return;

  await Promise.all(
    readerFrames(subscribers, event).map(({ rows, readers }) => {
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
    const canReadOld = rowReadDecisions(accesses, event.entityType, movedFrom);
    const canReadNew = rowReadDecisions(accesses, event.entityType, rowData);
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
