// review:unreviewed

import type { ActivityAction, EntityHierarchy, EntityType } from 'shared';
import { hierarchy, isUnpublishedDraft } from 'shared';
import { entityCountHomePrefix, entityCountPrefix, signalCounterPrefix } from '#/modules/entities/counter-keys';
import { type CountedSignal, countedSignalsOf } from '#/modules/entities/stream/counted-signals';
import { getStringValue } from '../lib/row-image';
import type { CdcActivity } from '../pipeline/parse-message';
import type { CdcRowData, TableMeta } from '../types';

/** Counter deltas contributed by one change to a single channel. */
export interface CountDelta {
  /** Target channel key in `channel_counters`. */
  channelKey: string;
  /** Delta map; activity time keys (`e:li:h:<type>`, `e:lu:h:<type>`) carry epoch ms and merge via max. */
  deltas: Record<string, number>;
}

/**
 * Computes counter deltas for a change, plus organization bumps for its durable signals.
 * @param signals - Defaults to durable signals matching the table type and action.
 */
export function getCountDeltas(
  tableMeta: TableMeta,
  activity: CdcActivity,
  newRow: CdcRowData,
  oldRow: CdcRowData | null,
  h: EntityHierarchy = hierarchy,
  signals: CountedSignal[] = countedSignalsOf(tableMeta.type, activity.action, h),
): CountDelta[] {
  const deltas = getTableDeltas(tableMeta, activity, newRow, oldRow, h);
  if (!activity.organizationId || signals.length === 0) return deltas;
  const signalBumps = Object.fromEntries(signals.map(({ type }) => [`${signalCounterPrefix}${type}`, 1]));
  return [...deltas, { channelKey: activity.organizationId, deltas: signalBumps }];
}

function getTableDeltas(
  tableMeta: TableMeta,
  activity: CdcActivity,
  newRow: CdcRowData,
  oldRow: CdcRowData | null,
  h: EntityHierarchy,
): CountDelta[] {
  const { action, organizationId } = activity;

  // Organizations are excluded from counter rows, matching `recountChannelCounters`.
  if (tableMeta.type === 'organization') return [];

  if (tableMeta.kind === 'resource' && (tableMeta.type === 'membership' || tableMeta.type === 'invitation')) {
    const delta = tableMeta.type === 'membership' ? getMembershipDelta(action, newRow, oldRow) : getInvitationDelta(action, newRow, oldRow);
    return delta ? [delta] : [];
  }

  // Non-countable rows produce no deltas, matching SQL recalculation.
  if (tableMeta.kind === 'entity' && organizationId) {
    const countAction = deriveCountAction(action, newRow, oldRow);
    const deltas = countAction ? getEntityDeltas(countAction, organizationId, tableMeta.type, newRow, oldRow, h) : [];

    // Creates and updates advance home channel activity time (publishes arrive as creates; restores do not).
    if (h.isProduct(tableMeta.type) && countAction !== null && countAction !== 'delete') {
      const activityAtKey =
        action === 'create' && countAction === 'create' ? `e:li:h:${tableMeta.type}` : countAction === 'update' ? `e:lu:h:${tableMeta.type}` : null;
      if (activityAtKey) {
        // Prefer `publishedAt` for `e:li:h:` to match SQL recalculation.
        const activityAtSource = activityAtKey.startsWith('e:li:')
          ? (getStringValue(newRow, 'publishedAt') ?? getStringValue(newRow, 'createdAt'))
          : getStringValue(newRow, 'updatedAt');
        const parsedMs = activityAtSource ? Date.parse(activityAtSource) : Number.NaN;
        deltas.push({
          channelKey: h.resolveHomeId(tableMeta.type, newRow) ?? organizationId,
          deltas: { [activityAtKey]: Number.isNaN(parsedMs) ? Date.now() : parsedMs },
        });
      }
    }

    return deltas;
  }

  return [];
}

/** True for active, published rows included in entity counts and activity times. */
function isCountableRow(row: CdcRowData): boolean {
  return row.deletedAt == null && !isUnpublishedDraft(row);
}

/** Maps a WAL action relative to the countable set: entering -> create, exiting -> delete, outside -> null. */
function deriveCountAction(action: ActivityAction, newRow: CdcRowData, oldRow: CdcRowData | null): ActivityAction | null {
  // Soft deletes include the prior row; creates and hard deletes carry one row image.
  if (action === 'delete' && oldRow) return isCountableRow(oldRow) ? action : null;
  // Parser rejects updates missing an old row.
  if (action !== 'update' || !oldRow) return isCountableRow(newRow) ? action : null;
  const wasCountable = isCountableRow(oldRow);
  const nowCountable = isCountableRow(newRow);
  if (wasCountable && !nowCountable) return 'delete';
  if (!wasCountable && nowCountable) return 'create';
  return wasCountable && nowCountable ? 'update' : null;
}

/** Returns null if required `channelId` or `role` is missing. */
function getMembershipDelta(action: ActivityAction, newRow: CdcRowData, oldRow: CdcRowData | null): CountDelta | null {
  const channelId = getStringValue(newRow, 'channelId');
  if (!channelId) return null;

  if (action === 'create') {
    const role = getStringValue(newRow, 'role');
    return role ? { channelKey: channelId, deltas: { [`m:c:${role}`]: 1, 'm:c:total': 1 } } : null;
  }

  if (action === 'delete') {
    const role = getStringValue(newRow, 'role');
    return role ? { channelKey: channelId, deltas: { [`m:c:${role}`]: -1, 'm:c:total': -1 } } : null;
  }

  if (action === 'update' && oldRow) {
    const oldRole = getStringValue(oldRow, 'role');
    const newRole = getStringValue(newRow, 'role');
    if (oldRole && newRole && oldRole !== newRole) {
      return { channelKey: channelId, deltas: { [`m:c:${oldRole}`]: -1, [`m:c:${newRole}`]: 1 } };
    }
  }

  return null;
}

/** Tracks draft and pending invitations in `m:c:pending`, excluding declined ones. */
function getInvitationDelta(action: ActivityAction, newRow: CdcRowData, oldRow: CdcRowData | null): CountDelta | null {
  const channelId = getStringValue(newRow, 'channelId');
  if (!channelId) return null;

  if (action === 'create') {
    if (newRow.status === 'declined') return null;
    return { channelKey: channelId, deltas: { 'm:c:pending': 1 } };
  }

  if (action === 'delete') {
    if (newRow.status === 'declined') return null;
    return { channelKey: channelId, deltas: { 'm:c:pending': -1 } };
  }

  if (action === 'update' && oldRow) {
    const wasOpen = oldRow.status !== 'declined';
    const isOpen = newRow.status !== 'declined';
    if (wasOpen && !isOpen) {
      return { channelKey: channelId, deltas: { 'm:c:pending': -1 } };
    }
    if (!wasOpen && isOpen) {
      return { channelKey: channelId, deltas: { 'm:c:pending': 1 } };
    }
  }

  return null;
}

/** Counts rows on every non-null ancestor plus home channel (`e:c:h:`). */
function getEntityDeltas(
  action: ActivityAction,
  organizationId: string,
  entityType: EntityType,
  newRow: CdcRowData,
  oldRow: CdcRowData | null,
  h: EntityHierarchy,
): CountDelta[] {
  const counterKey = `${entityCountPrefix}${entityType}`;
  const selfCountKey = `${entityCountHomePrefix}${entityType}`;

  if (action === 'create' || action === 'delete') {
    const value = action === 'create' ? 1 : -1;
    const row = action === 'delete' ? (oldRow ?? newRow) : newRow;
    const deltas: CountDelta[] = [{ channelKey: organizationId, deltas: { [counterKey]: value } }];
    for (const ancestor of h.resolveNonNullAncestors(entityType, row)) {
      if (ancestor.id === organizationId) continue;
      deltas.push({ channelKey: ancestor.id, deltas: { [counterKey]: value } });
    }
    // Home count records a row only at its deepest non-null ancestor.
    const home = h.resolveHomeId(entityType, row) ?? organizationId;
    deltas.push({ channelKey: home, deltas: { [selfCountKey]: value } });
    return deltas;
  }

  if (action === 'update' && oldRow) {
    const oldIds = new Set(h.resolveNonNullAncestors(entityType, oldRow).map((ancestor) => ancestor.id));
    const newIds = new Set(h.resolveNonNullAncestors(entityType, newRow).map((ancestor) => ancestor.id));
    const deltas: CountDelta[] = [];
    for (const id of newIds) {
      if (!oldIds.has(id)) deltas.push({ channelKey: id, deltas: { [counterKey]: 1 } });
    }
    for (const id of oldIds) {
      if (!newIds.has(id)) deltas.push({ channelKey: id, deltas: { [counterKey]: -1 } });
    }
    const oldHome = h.resolveHomeId(entityType, oldRow) ?? organizationId;
    const newHome = h.resolveHomeId(entityType, newRow) ?? organizationId;
    if (oldHome !== newHome) {
      deltas.push({ channelKey: oldHome, deltas: { [selfCountKey]: -1 } });
      deltas.push({ channelKey: newHome, deltas: { [selfCountKey]: 1 } });
    }
    return deltas;
  }

  return [];
}
