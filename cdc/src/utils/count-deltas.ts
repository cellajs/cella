import type { ActivityAction, EntityHierarchy, EntityType } from 'shared';
import { hierarchy } from 'shared';
import { entityCountHomePrefix, entityCountPrefix, signalVersionPrefix } from '#/modules/entities/counter-keys';
import { type VersionedSignal, versionedSignalsOf } from '#/modules/entities/stream/versioned-signals';
import type { CdcActivity } from '../pipeline/parse-message';
import type { CdcRowData, TableMeta } from '../types';
import { isCountableRow } from './countability';
import { getStringValue } from './get-string-value';

/** What one change adds to the counters of one channel. */
export interface CountDelta {
  /** The channel whose `channel_counters` row takes the deltas. */
  channelKey: string;
  /** An activity stamp key (`e:li:h:<type>`, `e:lu:h:<type>`) carries epoch ms and merges as a maximum. */
  deltas: Record<string, number>;
}

/**
 * Counter deltas of one change, plus a version bump on its organization's row per versioned signal the change moves.
 * @param signals - Defaults to the versioned signals of the table's type for this action.
 */
export function getCountDeltas(
  tableMeta: TableMeta,
  activity: CdcActivity,
  newRow: CdcRowData,
  oldRow: CdcRowData | null,
  h: EntityHierarchy = hierarchy,
  signals: VersionedSignal[] = versionedSignalsOf(tableMeta.type, activity.action, h),
): CountDelta[] {
  const deltas = getTableDeltas(tableMeta, activity, newRow, oldRow, h);
  if (!activity.organizationId || signals.length === 0) return deltas;
  const versions = Object.fromEntries(signals.map(({ type }) => [`${signalVersionPrefix}${type}`, 1]));
  return [...deltas, { channelKey: activity.organizationId, deltas: versions }];
}

function getTableDeltas(
  tableMeta: TableMeta,
  activity: CdcActivity,
  newRow: CdcRowData,
  oldRow: CdcRowData | null,
  h: EntityHierarchy,
): CountDelta[] {
  const { action, organizationId } = activity;

  // Organizations count on no counter row, matching `recalculateCounters`.
  if (tableMeta.type === 'organization') return [];

  if (tableMeta.kind === 'resource' && (tableMeta.type === 'membership' || tableMeta.type === 'invitation')) {
    const delta = tableMeta.type === 'membership' ? getMembershipDelta(action, newRow, oldRow) : getInvitationDelta(action, newRow, oldRow);
    return delta ? [delta] : [];
  }

  // Changes outside the countable set move nothing, matching the SQL repair.
  if (tableMeta.kind === 'entity' && organizationId) {
    const countAction = deriveCountAction(tableMeta.type, action, newRow, oldRow);
    const deltas = countAction ? getEntityDeltas(countAction, organizationId, tableMeta.type, newRow, oldRow, h) : [];

    // Only a create into the countable set or an update inside it stamps the home channel, never a publish or restore.
    if (h.isProduct(tableMeta.type) && countAction !== null && countAction !== 'delete') {
      const stampKey =
        action === 'create' && countAction === 'create' ? `e:li:h:${tableMeta.type}` : countAction === 'update' ? `e:lu:h:${tableMeta.type}` : null;
      if (stampKey) {
        // `e:li:h:` prefers `publishedAt` for CDC and the recalculation to stamp the same instant.
        const stampSource = stampKey.startsWith('e:li:')
          ? (getStringValue(newRow, 'publishedAt') ?? getStringValue(newRow, 'createdAt'))
          : getStringValue(newRow, 'updatedAt');
        const parsedMs = stampSource ? Date.parse(stampSource) : Number.NaN;
        deltas.push({
          channelKey: h.resolveDeepestAncestorId(tableMeta.type, newRow) ?? organizationId,
          deltas: { [stampKey]: Number.isNaN(parsedMs) ? Date.now() : parsedMs },
        });
      }
    }

    return deltas;
  }

  return [];
}

/** Maps a WAL action by the countable set: entering it is a create, leaving it a delete, staying outside it null. */
function deriveCountAction(entityType: string, action: ActivityAction, newRow: CdcRowData, oldRow: CdcRowData | null): ActivityAction | null {
  // A soft delete carries the row before the delete; a create or a hard delete carries one row image.
  if (action === 'delete' && oldRow) return isCountableRow(entityType, oldRow) ? action : null;
  // The parser refuses an update without its old row.
  if (action !== 'update' || !oldRow) return isCountableRow(entityType, newRow) ? action : null;
  const wasCountable = isCountableRow(entityType, oldRow);
  const nowCountable = isCountableRow(entityType, newRow);
  if (wasCountable && !nowCountable) return 'delete';
  if (!wasCountable && nowCountable) return 'create';
  return wasCountable && nowCountable ? 'update' : null;
}

/** `channelId` and `role` are NOT NULL: a row missing one is malformed and yields no delta. */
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

/** `m:c:pending` counts held and pending invitations, never a declined one. */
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

/** A row counts on every non-null ancestor: members screen catchup changes against their own channel's counters. */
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
    // The home count takes a row only at its deepest non-null ancestor.
    const home = h.resolveDeepestAncestorId(entityType, row) ?? organizationId;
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
    const oldHome = h.resolveDeepestAncestorId(entityType, oldRow) ?? organizationId;
    const newHome = h.resolveDeepestAncestorId(entityType, newRow) ?? organizationId;
    if (oldHome !== newHome) {
      deltas.push({ channelKey: oldHome, deltas: { [selfCountKey]: -1 } });
      deltas.push({ channelKey: newHome, deltas: { [selfCountKey]: 1 } });
    }
    return deltas;
  }

  return [];
}
