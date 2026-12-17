// review:unreviewed

import { type ActivityAction, actionToVerb, activityActions, hierarchy, isBoundRow } from 'shared';
import { readRateLimit, userReadFraction } from 'shared/sync/sync-pace';
import { asRecord } from 'shared/utils/as-record';
import { chunks } from 'shared/utils/chunks';
import type { ActivityRow } from '#/lib/activity-bus';
import { sendChange, sendMoveOuts } from '#/modules/entities/helpers/send-to-stream';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { maxStreamChangeRows } from '#/modules/entities/stream/frames';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import { log } from '#/utils/logger';

/** Sends an audience may start at once after a quiet spell: a few quick edits reach readers without a wait. */
export const changeBurst = 3;

/** Shortest time between sends to one audience: a busy audience leaves a reader `userReadFraction` of the read rate limit. */
export const changeHoldMs = Math.ceil((readRateLimit.duration * 1000) / (readRateLimit.points * (1 - userReadFraction) - changeBurst));

/** Held rows across all audiences at which everything held is sent: about 5 MB at about 1 KB a row. */
const maxHeldRows = 5000;

/** One audience's held changes: the shared fields of its first event, each row once, and the end of its interval. */
interface HeldChanges {
  event: StreamProductEvent;
  rows: Map<string, { action: ActivityAction; row: ActivityRow }>;
  timer: ReturnType<typeof setTimeout>;
  /** Sends the audience may still start at once, at most `changeBurst`. */
  sendsLeft: number;
}

/** Open intervals by audience; an interval stays open while its audience keeps changing. */
const heldByAudience = new Map<string, HeldChanges>();
let heldRows = 0;
let closing = false;

/** Key of rows the same clients may read, grouped like CDC's messages: organization, type and home channel. */
const audienceOf = (event: StreamProductEvent, row: object = event) =>
  `${event.organizationId}|${event.entityType}|${hierarchy.resolveHomeId(event.entityType, asRecord(row))}`;

/** Held changes that a change sent at once must not overtake: its audience's and each moved row's old audience's. */
function heldBefore(event: StreamProductEvent): HeldChanges[] {
  const moved = event.rows.flatMap(({ movedFrom }) => (movedFrom ? [audienceOf(event, movedFrom)] : []));
  return [...new Set([audienceOf(event), ...moved])].flatMap((key) => heldByAudience.get(key) ?? []);
}

/**
 * Sends the change frames and an update's move-outs side by side: a stalled reader delays neither.
 * A failure closes the organization's streams: nothing tells which readers got the change, and a catchup reads it.
 */
async function sendFrames(event: StreamProductEvent): Promise<void> {
  try {
    await Promise.all([sendChange(event), event.action === 'update' && sendMoveOuts(event)]);
  } catch (error) {
    log.error('Failed to send entity change event', { error, activityIds: event.rows.map((row) => row.activityId) });
    await closeOrganizationStreams([event.organizationId], 'send_failed');
  }
}

/**
 * Sends held rows per action in commit order, at most `maxStreamChangeRows` an event: every frame names its rows,
 * and a writer knows its change. Sends start in turn and each writes before it awaits, which keeps stream order.
 */
function sendHeld(changes: HeldChanges): Promise<void>[] {
  const held = [...changes.rows.values()];
  changes.rows = new Map();
  heldRows -= held.length;
  return activityActions.flatMap((action) => {
    const rows = held
      .filter((entry) => entry.action === action)
      .map(({ row }) => row)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    const type = `${changes.event.entityType}.${actionToVerb(action)}` as const;
    return chunks(rows, maxStreamChangeRows).map((frameRows) => sendFrames({ ...changes.event, type, action, rows: frameRows }));
  });
}

/** Holds each row once: a later change replaces the earlier, except that an update of a created row stays a create. */
function hold(changes: HeldChanges, event: StreamProductEvent): void {
  for (const row of event.rows) {
    const held = changes.rows.get(row.rowData.id);
    if (!held) heldRows++;
    changes.rows.set(row.rowData.id, { action: held?.action === 'create' && event.action === 'update' ? 'create' : event.action, row });
  }
}

/** Whether an action's held rows fill a frame: sending them now keeps each tick under `maxPendingStreamBytes`. */
const reachesRowBound = (changes: HeldChanges) =>
  activityActions.some((action) => [...changes.rows.values()].filter((entry) => entry.action === action).length >= maxStreamChangeRows);

/** Sends the held rows and starts the next interval; an interval that held nothing returns one send to the burst. */
function endInterval(key: string, changes: HeldChanges): void {
  if (changes.rows.size === 0 && ++changes.sendsLeft === changeBurst) {
    heldByAudience.delete(key);
    return;
  }
  changes.timer = setTimeout(() => endInterval(key, changes), changeHoldMs);
  if (changes.rows.size === 0) return;
  try {
    void Promise.all(sendHeld(changes));
  } catch (error) {
    log.error('Failed to send held stream changes', { error, audience: key });
  }
}

/**
 * Sends a product event's change frames, paced per audience; bound rows are skipped: their host's change covers them.
 * A move, an event over `maxStreamChangeRows` rows or a change at shutdown goes at once, after what its audiences hold.
 * Readers are decided when a frame is sent: a member removed while the change is held gets nothing.
 */
export async function sendOrHoldChange(streamed: StreamProductEvent): Promise<void> {
  const event = { ...streamed, rows: streamed.rows.filter(({ rowData }) => !isBoundRow(streamed.entityType, rowData)) };
  if (event.rows.length === 0) return;
  if (closing || event.rows.length > maxStreamChangeRows || event.rows.some(({ movedFrom }) => movedFrom)) {
    await Promise.all([...heldBefore(event).flatMap(sendHeld), sendFrames(event)]);
    return;
  }

  const key = audienceOf(event);
  const changes = heldByAudience.get(key);
  if (!changes) {
    const opened: HeldChanges = {
      event,
      rows: new Map(),
      sendsLeft: changeBurst - 1,
      timer: setTimeout(() => endInterval(key, opened), changeHoldMs),
    };
    heldByAudience.set(key, opened);
    await sendFrames(event);
    return;
  }
  if (changes.sendsLeft > 0 && changes.rows.size === 0) {
    changes.sendsLeft--;
    await sendFrames(event);
    return;
  }

  hold(changes, event);
  if (heldRows >= maxHeldRows) await sendHeldChanges();
  else if (reachesRowBound(changes)) await Promise.all(sendHeld(changes));
}

/** Sends everything held and ends every interval: the next change of each audience goes at once. */
export async function sendHeldChanges(): Promise<void> {
  const held = [...heldByAudience.values()];
  heldByAudience.clear();
  for (const changes of held) clearTimeout(changes.timer);
  await Promise.all(held.flatMap(sendHeld));
}

/** At shutdown: sends what is held, and every later change goes at once. Resolves once the held frames are written. */
export async function sendHeldChangesOnStop(): Promise<void> {
  closing = true;
  await sendHeldChanges();
}
