// review:unreviewed

import type { EntityHierarchy } from 'shared';
import { hierarchy } from 'shared';
import { isMaxMergeKey } from '#/modules/entities/counter-keys';
import { type DurableSignal, durableSignalsOf } from '#/modules/entities/stream/durable-signals';
import { isTombstone } from '../lib/row-image';
import type { ParseMessageResult } from '../pipeline/parse-message';
import type { CounterDeltas, PendingChange } from '../types';
import { getCountDeltas } from './count-deltas';

/** Sequence groups per organization and merged count deltas for a flush. */
export interface FlushDeltaPlan {
  organizationSequenceGroups: OrganizationSequenceGroup[];
  /** Merged count deltas by channel id, excluding sequence, frontier and last-move keys. */
  countDeltasByChannelId: CounterDeltas;
}

/** Sequenceable changes for one organization in a flush, assigned consecutive `seq` values. */
interface OrganizationSequenceGroup {
  orgKey: string;
  /** Sequenceable changes in WAL order; `seq` is assigned after counter UPSERT RETURNING. */
  changes: PendingChange[];
}

/** Merges `deltas` into `map` for `channelId` (sums counts; keeps max for timestamps and frontiers). */
export function mergeDelta(map: CounterDeltas, channelId: string, deltas: Record<string, number>): void {
  const existing = map.get(channelId);
  if (existing) {
    for (const [key, value] of Object.entries(deltas)) {
      existing[key] = isMaxMergeKey(key) ? Math.max(existing[key] ?? 0, value) : (existing[key] ?? 0) + value;
    }
  } else {
    map.set(channelId, { ...deltas });
  }
}

type SequenceableChange = Pick<ParseMessageResult, 'tableMeta' | 'activity' | 'rowData'>;

/** True for changes that produce or keep a product row in its table (excludes hard deletes). */
export function isSequenceable({ tableMeta, activity: { action }, rowData }: SequenceableChange, h: EntityHierarchy = hierarchy): boolean {
  if (tableMeta.kind !== 'entity' || !h.isProduct(tableMeta.type)) return false;
  return action === 'create' || action === 'update' || (action === 'delete' && isTombstone(rowData));
}

export function organizationOf({ result: { tableMeta, activity, rowData } }: Pick<PendingChange, 'result'>): string {
  if (!activity.organizationId) {
    throw new Error(`No organization for ${tableMeta.type} row ${rowData.id}: the hierarchy model requires an organization ancestor`);
  }
  return activity.organizationId;
}

/** Suppresses row-identifying durable signals for channels deleted in the same flush as an ancestor. */
function flushSignals(changes: PendingChange[], h: EntityHierarchy = hierarchy): (change: PendingChange) => DurableSignal[] {
  const isChannelDelete = ({ result: { tableMeta, activity } }: PendingChange) => activity.action === 'delete' && h.isChannel(tableMeta.type);
  const deletedChannelIds = new Set(changes.filter(isChannelDelete).map(({ result }) => result.rowData.id));
  return (change) => {
    const { tableMeta, activity, rowData } = change.result;
    const signals = durableSignalsOf(tableMeta.type, activity.action, h);
    const covered = isChannelDelete(change) && h.resolveNonNullAncestors(tableMeta.type, rowData).some(({ id }) => deletedChannelIds.has(id));
    return covered ? signals.filter(({ identifiesRow }) => !identifiesRow) : signals;
  };
}

/** Plans per-organization sequence ranges and merges count deltas in WAL order. */
export function planFlushDeltas(changes: PendingChange[], h: EntityHierarchy = hierarchy): FlushDeltaPlan {
  const sequenceable = changes.filter(({ result }) => isSequenceable(result, h));
  const organizationSequenceGroups = [...Map.groupBy(sequenceable, organizationOf)].map(([orgKey, group]) => ({ orgKey, changes: group }));

  const signalsOf = flushSignals(changes, h);
  const countDeltasByChannelId: CounterDeltas = new Map();
  for (const change of changes) {
    const { result, cascadeCounts } = change;
    for (const { channelId, deltas } of getCountDeltas(result.tableMeta, result.activity, result.rowData, result.oldRowData, h, signalsOf(change))) {
      mergeDelta(countDeltasByChannelId, channelId, deltas);
    }
    // Apply counts from suppressed cascaded deletes attached to the channel delete.
    for (const [channelId, deltas] of cascadeCounts ?? []) mergeDelta(countDeltasByChannelId, channelId, deltas);
  }

  return { organizationSequenceGroups, countDeltasByChannelId };
}
