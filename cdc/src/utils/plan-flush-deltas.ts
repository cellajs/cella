// review:unreviewed

import type { EntityHierarchy } from 'shared';
import { hierarchy, isBoundRow } from 'shared';
import { isMaxMergeKey, signalCounterPrefix } from '#/modules/entities/counter-keys';
import { type CountedSignal, countedSignalsOf } from '#/modules/entities/stream/counted-signals';
import { isTombstone } from '../lib/row-image';
import type { CdcActivity, ParseMessageResult } from '../pipeline/parse-message';
import type { CdcRowData, CounterDeltas, PendingChange } from '../types';
import { getCountDeltas } from './count-deltas';

/** One sequence group per organization, plus the accumulated count deltas. */
export interface FlushDeltaPlan {
  organizationSequenceGroups: OrganizationSequenceGroup[];
  /** Merged across all changes by channelKey; excludes sequence and frontier deltas. */
  countDeltasByChannelKey: CounterDeltas;
}

/** The sequenceable changes of one organization in one flush, which take consecutive values of its sequence. */
interface OrganizationSequenceGroup {
  /** The organization whose sequence this group reserves from. */
  orgKey: string;
  /** Sequenceable changes in WAL order, one sequence value each; seq values are assigned after RETURNING. */
  changes: PendingChange[];
}

/** Home key of a product row: its deepest populated ancestor, else the organization; throws without either. */
export function resolveChannelKey(entityType: string, rowData: CdcRowData, activity: CdcActivity, h: EntityHierarchy = hierarchy): string {
  const deepest = h.resolveHomeId(entityType, rowData);
  if (deepest) return deepest;
  if (activity.organizationId) return activity.organizationId;
  throw new Error(`No channel for ${entityType} row ${rowData.id}: the hierarchy model requires an organization ancestor`);
}

/** Merges deltas into those of a channel key: a count adds up, an activity time or a frontier keeps the highest value. */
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

/** True for a change that leaves a product row in its table; false for a bound row, which no range fetch serves. */
export function isSequenceable({ tableMeta, activity: { action }, rowData }: SequenceableChange, h: EntityHierarchy = hierarchy): boolean {
  if (tableMeta.kind !== 'entity' || !h.isProduct(tableMeta.type) || isBoundRow(tableMeta.type, rowData)) return false;
  return action === 'create' || action === 'update' || (action === 'delete' && isTombstone(rowData));
}

export function organizationOf({ result: { tableMeta, activity, rowData } }: Pick<PendingChange, 'result'>): string {
  if (!activity.organizationId) {
    throw new Error(`No organization for ${tableMeta.type} row ${rowData.id}: the hierarchy model requires an organization ancestor`);
  }
  return activity.organizationId;
}

/** A channel deleted in one flush with an ancestor moves no row-naming signal: readers drop it with the ancestor. */
function flushSignals(changes: PendingChange[], h: EntityHierarchy = hierarchy): (change: PendingChange) => CountedSignal[] {
  const isChannelDelete = ({ result: { tableMeta, activity } }: PendingChange) => activity.action === 'delete' && h.isChannel(tableMeta.type);
  const deletedChannelIds = new Set(changes.filter(isChannelDelete).map(({ result }) => result.rowData.id));
  return (change) => {
    const { tableMeta, activity, rowData } = change.result;
    const signals = countedSignalsOf(tableMeta.type, activity.action, h);
    const covered = isChannelDelete(change) && h.resolveNonNullAncestors(tableMeta.type, rowData).some(({ id }) => deletedChannelIds.has(id));
    return covered ? signals.filter(({ namesRow }) => !namesRow) : signals;
  };
}

/** Plans one sequence range per organization, shared by every product type in WAL order, and merges count deltas. */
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
    // Cascaded rows' deletes were suppressed: the channel delete carries their counts.
    for (const [channelKey, deltas] of cascadeCounts ?? []) mergeDelta(countDeltasByChannelKey, channelKey, deltas);
  }

  return { organizationSequenceGroups, countDeltasByChannelKey };
}

/**
 * The counter each change gave its signals: per organization and signal type, consecutive values up to the stored one.
 * A cascade's counts, moved without a change of their own, sit below these counters: a client sees a gap.
 * @param changes - The changes the flush recorded, in commit order.
 * @param counters - The counter row of each organization as the flush left it.
 * @returns Counters by signal type per change: empty for a covered change, absent for one that moves no signal.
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
    // An empty record tells the API to send no live signal for the covered change.
    if (signals.length < countedSignalsOf(tableMeta.type, activity.action, h).length) countersByChange.set(change, {});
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
