// review:unreviewed

import { type ActivityAction, actionToVerb, activityActions, hierarchy, isBoundRow } from 'shared';
import { readRateLimit, userReadShare } from 'shared/sync/sync-pace';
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

/** Shortest time between sends to one audience: a busy audience leaves a reader `userReadShare` of the read rate limit. */
export const changeBundleMs = Math.ceil((readRateLimit.duration * 1000) / (readRateLimit.points * (1 - userReadShare) - changeBurst));

/** Held rows across all audiences at which everything held is sent: about 5 MB at about 1 KB a row. */
const maxHeldRows = 5000;

/** One audience's held changes: the shared fields of its first event, each row once, and the end of its interval. */
interface ChangeBundle {
  event: StreamProductEvent;
  rows: Map<string, { action: ActivityAction; row: ActivityRow }>;
  timer: ReturnType<typeof setTimeout>;
  /** Sends the audience may still start at once, at most `changeBurst`. */
  sendsLeft: number;
}

/** Open intervals by audience; an interval stays open while its audience keeps changing. */
const bundles = new Map<string, ChangeBundle>();
let heldRows = 0;
let closing = false;

/** Key of rows the same clients may read, grouped like CDC's messages: organization, type and home channel. */
const audienceOf = (event: StreamProductEvent, row: object = event) =>
  `${event.organizationId}|${event.entityType}|${hierarchy.resolveHomeId(event.entityType, asRecord(row))}`;

/** Held bundles that a change sent at once must not overtake: its audience's and each moved row's old audience's. */
function bundlesBefore(event: StreamProductEvent): ChangeBundle[] {
  const moved = event.rows.flatMap(({ movedFrom }) => (movedFrom ? [audienceOf(event, movedFrom)] : []));
  return [...new Set([audienceOf(event), ...moved])].flatMap((key) => bundles.get(key) ?? []);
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
function sendHeld(bundle: ChangeBundle): Promise<void>[] {
  const held = [...bundle.rows.values()];
  bundle.rows = new Map();
  heldRows -= held.length;
  return activityActions.flatMap((action) => {
    const rows = held
      .filter((entry) => entry.action === action)
      .map(({ row }) => row)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    const type = `${bundle.event.entityType}.${actionToVerb(action)}` as const;
    return chunks(rows, maxStreamChangeRows).map((frameRows) => sendFrames({ ...bundle.event, type, action, rows: frameRows }));
  });
}

/** Holds each row once: a later change replaces the earlier, except that an update of a created row stays a create. */
function hold(bundle: ChangeBundle, event: StreamProductEvent): void {
  for (const row of event.rows) {
    const held = bundle.rows.get(row.rowData.id);
    if (!held) heldRows++;
    bundle.rows.set(row.rowData.id, { action: held?.action === 'create' && event.action === 'update' ? 'create' : event.action, row });
  }
}

/** Whether an action's held rows fill a frame: sending them now keeps each tick under `maxPendingStreamBytes`. */
const reachesRowBound = (bundle: ChangeBundle) =>
  activityActions.some((action) => [...bundle.rows.values()].filter((entry) => entry.action === action).length >= maxStreamChangeRows);

/** Sends the held rows and starts the next interval; an interval that held nothing returns one send to the burst. */
function endInterval(key: string, bundle: ChangeBundle): void {
  if (bundle.rows.size === 0 && ++bundle.sendsLeft === changeBurst) {
    bundles.delete(key);
    return;
  }
  bundle.timer = setTimeout(() => endInterval(key, bundle), changeBundleMs);
  if (bundle.rows.size === 0) return;
  try {
    void Promise.all(sendHeld(bundle));
  } catch (error) {
    log.error('Failed to send held stream changes', { error, audience: key });
  }
}

/**
 * Sends a product event's change frames, paced per audience; bound rows are skipped: their host's change covers them.
 * A move, an event over `maxStreamChangeRows` rows or a change at shutdown goes at once, after what its audiences hold.
 * Readers are decided when a frame is sent: a member removed while the change is held gets nothing.
 */
export async function bundleChange(streamed: StreamProductEvent): Promise<void> {
  const event = { ...streamed, rows: streamed.rows.filter(({ rowData }) => !isBoundRow(streamed.entityType, rowData)) };
  if (event.rows.length === 0) return;
  if (closing || event.rows.length > maxStreamChangeRows || event.rows.some(({ movedFrom }) => movedFrom)) {
    await Promise.all([...bundlesBefore(event).flatMap(sendHeld), sendFrames(event)]);
    return;
  }

  const key = audienceOf(event);
  const bundle = bundles.get(key);
  if (!bundle) {
    const opened: ChangeBundle = {
      event,
      rows: new Map(),
      sendsLeft: changeBurst - 1,
      timer: setTimeout(() => endInterval(key, opened), changeBundleMs),
    };
    bundles.set(key, opened);
    await sendFrames(event);
    return;
  }
  if (bundle.sendsLeft > 0 && bundle.rows.size === 0) {
    bundle.sendsLeft--;
    await sendFrames(event);
    return;
  }

  hold(bundle, event);
  if (heldRows >= maxHeldRows) await sendHeldChanges();
  else if (reachesRowBound(bundle)) await Promise.all(sendHeld(bundle));
}

/** Sends everything held and ends every interval: the next change of each audience goes at once. */
export async function sendHeldChanges(): Promise<void> {
  const held = [...bundles.values()];
  bundles.clear();
  for (const bundle of held) clearTimeout(bundle.timer);
  await Promise.all(held.flatMap(sendHeld));
}

/** At shutdown: sends what is held, and every later change goes at once. Resolves once the held frames are written. */
export async function closeChangeBundles(): Promise<void> {
  closing = true;
  await sendHeldChanges();
}
