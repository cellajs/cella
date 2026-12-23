// review:unreviewed

import type { EntityHierarchy } from 'shared';
import { hierarchy } from 'shared';
import { isMaxMergeKey, signalCounterPrefix } from '#/modules/entities/counter-keys';
import { type DurableSignal, durableSignalsOf } from '#/modules/entities/stream/durable-signals';
import { isTombstone } from '../lib/row-image';
import type { CdcActivity, ParseMessageResult } from '../pipeline/parse-message';
import type { CdcRowData, CounterDeltas, PendingChange } from '../types';
import { getCountDeltas } from './count-deltas';

/** Sequence groups per organization and merged count deltas for a flush. */
export interface FlushDeltaPlan {
  organizationSequenceGroups: OrganizationSequenceGroup[];
  /** Merged count deltas by channel key, excluding sequence and frontier keys. */
  countDeltasByChannelKey: CounterDeltas;
}

/** Sequenceable changes for one organization in a flush, assigned consecutive `seq` values. */
interface OrganizationSequenceGroup {
  orgKey: string;
  /** Sequenceable changes in WAL order; `seq` is assigned after counter UPSERT RETURNING. */
  changes: PendingChange[];
}

/** Returns a product row's home channel key (deepest populated ancestor or organization); throws if missing. */
export function resolveChannelKey(entityType: string, rowData: CdcRowData, activity: CdcActivity, h: EntityHierarchy = hierarchy): string {
  const deepest = h.resolveHomeId(entityType, rowData);
  if (deepest) return deepest;
  if (activity.organizationId) return activity.organizationId;
  throw new Error(`No channel for ${entityType} row ${rowData.id}: the hierarchy model requires an organization ancestor`);
}

/** Merges `deltas` into `map` for `channelKey` (sums counts; keeps max for timestamps and frontiers). */
export function mergeDelta(map: CounterDeltas, channelKey: string, deltas: Record<string, number>): void {
  const existing = map.get(channelKey);
  if (existing) {
    for (const [key, value] of Object.entries(deltas)) {
      existing[key] = isMaxMergeKey(key) ? Math.max(existing[key] ?? 0, value) : (existing[key] ?? 0) + value;
    }
  } else {
    map.set(channelKey, { ...deltas });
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
  const countDeltasByChannelKey: CounterDeltas = new Map();
  for (const change of changes) {
    const { result, cascadeCounts } = change;
    for (const { channelKey, deltas } of getCountDeltas(result.tableMeta, result.activity, result.rowData, result.oldRowData, h, signalsOf(change))) {
      mergeDelta(countDeltasByChannelKey, channelKey, deltas);
    }
    // Apply counts from suppressed cascaded deletes attached to the channel delete.
    for (const [channelKey, deltas] of cascadeCounts ?? []) mergeDelta(countDeltasByChannelKey, channelKey, deltas);
  }

  return { organizationSequenceGroups, countDeltasByChannelKey };
}

/**
 * Maps each change to its assigned durable signal counters, walking backwards from post-flush totals.
 * Cascade counts without individual changes sit below these values, creating an expected gap.
 * @param changes - Recorded flush changes in commit order.
 * @param counters - Post-flush counter rows by channel key.
 * @returns Signal counters per change: empty object when suppressed, omitted when no signal applies.
 */
export function signalCountersOf(
  changes: PendingChange[],
  counters: CounterDeltas,
  h: EntityHierarchy = hierarchy,
): Map<PendingChange, Record<string, number>> {
  const signalsOf = flushSignals(changes, h);
  const next = new Map<string, number>();
  const countersByChange = new Map<PendingChange, Record<string, number>>();
  for (const change of changes.toReversed()) {
    const { tableMeta, activity } = change.result;
    if (!activity.organizationId) continue;
    const signals = signalsOf(change);
    // Empty record instructs the API to omit the live signal for this covered change.
    if (signals.length < durableSignalsOf(tableMeta.type, activity.action, h).length) countersByChange.set(change, {});
    for (const { type } of signals) {
      const key = `${activity.organizationId}:${type}`;
      const counter = next.get(key) ?? counters.get(activity.organizationId)?.[`${signalCounterPrefix}${type}`];
      if (counter === undefined) continue;
      next.set(key, counter - 1);
      countersByChange.set(change, { ...countersByChange.get(change), [type]: counter });
    }
  }
  return countersByChange;
}
