import type { EntityHierarchy } from 'shared';
import { hierarchy, isBoundRow } from 'shared';
import { isMaxMergeKey, signalVersionPrefix } from '#/modules/entities/counter-keys';
import { type VersionedSignal, versionedSignalsOf } from '#/modules/entities/stream/versioned-signals';
import type { CdcActivity, ParseMessageResult } from '../pipeline/parse-message';
import type { CdcRowData, CounterDeltas, PendingEvent } from '../types';
import { getCountDeltas } from './count-deltas';
import { isTombstone } from './is-tombstone';

/** One sequence group per organization, plus the accumulated count deltas. */
export interface BatchUnifiedDeltaPlan {
  orgSequenceGroups: OrgSequenceGroup[];
  /** Merged across all events by channelKey; excludes sequence and frontier deltas. */
  countDeltasByChannelKey: CounterDeltas;
}

/** The stampable changes of one organization in one flush, which take consecutive values of its sequence. */
export interface OrgSequenceGroup {
  /** The organization whose sequence this group reserves from. */
  orgKey: string;
  /** Stampable events in WAL order, one sequence value each; seq values are assigned after RETURNING. */
  events: PendingEvent[];
}

/** Home key of a product row: its deepest populated ancestor, else the organization; throws without either. */
export function resolveChannelKey(entityType: string, rowData: CdcRowData, activity: CdcActivity, h: EntityHierarchy = hierarchy): string {
  const deepest = h.resolveDeepestAncestorId(entityType, rowData);
  if (deepest) return deepest;
  if (activity.organizationId) return activity.organizationId;
  throw new Error(`No channel for ${entityType} row ${rowData.id}: the hierarchy model requires an organization ancestor`);
}

/** Merges deltas into those of a channel key: a count adds up, a stamp or a frontier keeps the highest value. */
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

type StampableChange = Pick<ParseMessageResult, 'tableMeta' | 'activity' | 'rowData'>;

/** True for a change that leaves a product row in its table; false for a bound row, which no range read serves. */
export function isStampable({ tableMeta, activity: { action }, rowData }: StampableChange, h: EntityHierarchy = hierarchy): boolean {
  if (tableMeta.kind !== 'entity' || !h.isProduct(tableMeta.type) || isBoundRow(tableMeta.type, rowData)) return false;
  return action === 'create' || action === 'update' || (action === 'delete' && isTombstone(rowData));
}

function organizationOf({ result: { tableMeta, activity, rowData } }: PendingEvent): string {
  if (!activity.organizationId) {
    throw new Error(`No organization for ${tableMeta.type} row ${rowData.id}: the hierarchy model requires an organization ancestor`);
  }
  return activity.organizationId;
}

/** A channel deleted in one flush with an ancestor moves no row-naming signal: readers drop it with the ancestor. */
function flushSignals(events: PendingEvent[], h: EntityHierarchy = hierarchy): (event: PendingEvent) => VersionedSignal[] {
  const isChannelDelete = ({ result: { tableMeta, activity } }: PendingEvent) => activity.action === 'delete' && h.isChannel(tableMeta.type);
  const deletedChannelIds = new Set(events.filter(isChannelDelete).map(({ result }) => result.rowData.id));
  return (event) => {
    const { tableMeta, activity, rowData } = event.result;
    const signals = versionedSignalsOf(tableMeta.type, activity.action, h);
    const covered = isChannelDelete(event) && h.resolveNonNullAncestors(tableMeta.type, rowData).some(({ id }) => deletedChannelIds.has(id));
    return covered ? signals.filter(({ namesRow }) => !namesRow) : signals;
  };
}

/** Plans one sequence range per organization, shared by every product type in WAL order, and merges count deltas. */
export function computeBatchUnifiedDeltas(events: PendingEvent[], h: EntityHierarchy = hierarchy): BatchUnifiedDeltaPlan {
  const stamped = events.filter(({ result }) => isStampable(result, h));
  const orgSequenceGroups = [...Map.groupBy(stamped, organizationOf)].map(([orgKey, group]) => ({ orgKey, events: group }));

  const signalsOf = flushSignals(events, h);
  const countDeltasByChannelKey: CounterDeltas = new Map();
  for (const event of events) {
    const { result, cascadeCounts } = event;
    for (const { channelKey, deltas } of getCountDeltas(result.tableMeta, result.activity, result.rowData, result.oldRowData, h, signalsOf(event))) {
      mergeDelta(countDeltasByChannelKey, channelKey, deltas);
    }
    // Cascaded rows' deletes were suppressed: the channel delete carries their counts.
    for (const [channelKey, deltas] of cascadeCounts ?? []) mergeDelta(countDeltasByChannelKey, channelKey, deltas);
  }

  return { orgSequenceGroups, countDeltasByChannelKey };
}

/**
 * The version each change gave its signals: per organization and signal type, consecutive values up to the counter.
 * A cascade's counts, moved without a change of their own, sit below these versions: a client sees a gap.
 * @param events - The changes the flush recorded, in commit order.
 * @param counters - The counter row of each organization as the flush left it.
 * @returns Versions by signal type per change: empty for a covered change, absent for one that moves no signal.
 */
export function signalVersionsOf(
  events: PendingEvent[],
  counters: CounterDeltas,
  h: EntityHierarchy = hierarchy,
): Map<PendingEvent, Record<string, number>> {
  const signalsOf = flushSignals(events, h);
  const next = new Map<string, number>();
  const versions = new Map<PendingEvent, Record<string, number>>();
  for (const event of events.toReversed()) {
    const { tableMeta, activity } = event.result;
    if (!activity.organizationId) continue;
    const signals = signalsOf(event);
    // An empty record tells the API to send no live signal for the covered change.
    if (signals.length < versionedSignalsOf(tableMeta.type, activity.action, h).length) versions.set(event, {});
    for (const { type } of signals) {
      const key = `${activity.organizationId}:${type}`;
      const version = next.get(key) ?? counters.get(activity.organizationId)?.[`${signalVersionPrefix}${type}`];
      if (version === undefined) continue;
      next.set(key, version - 1);
      versions.set(event, { ...versions.get(event), [type]: version });
    }
  }
  return versions;
}
