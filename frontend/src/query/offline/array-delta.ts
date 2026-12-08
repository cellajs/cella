import type { ArrayDelta } from 'shared/sync/array-delta';

export { type ArrayDelta, isArrayDelta } from 'shared/sync/array-delta';

/**
 * Returns the minimal `{ add, remove }` diff.
 * @public
 */
export function computeArrayDelta(oldIds: string[], newIds: string[]): ArrayDelta {
  const oldSet = new Set(oldIds);
  const newSet = new Set(newIds);
  return { add: newIds.filter((id) => !oldSet.has(id)), remove: oldIds.filter((id) => !newSet.has(id)) };
}
