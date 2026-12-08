import type { ArrayDelta } from 'shared/sync/array-delta';

export { type ArrayDelta, isArrayDelta } from 'shared/sync/array-delta';

/** @public */
export function computeArrayDelta(oldIds: string[], newIds: string[]): ArrayDelta {
  const oldSet = new Set(oldIds);
  const newSet = new Set(newIds);
  return { add: newIds.filter((id) => !oldSet.has(id)), remove: oldIds.filter((id) => !newSet.has(id)) };
}

/** The newer delta wins for an id that both deltas hold. */
export function mergeArrayDeltas(older: ArrayDelta, newer: ArrayDelta): ArrayDelta {
  const newerRemoveSet = new Set(newer.remove);
  const newerAddSet = new Set(newer.add);
  const mergedAdd = [...older.add.filter((id) => !newerRemoveSet.has(id) && !newerAddSet.has(id)), ...newer.add];
  const mergedRemove = [...older.remove.filter((id) => !newerAddSet.has(id) && !newerRemoveSet.has(id)), ...newer.remove];
  return { add: mergedAdd, remove: mergedRemove };
}
