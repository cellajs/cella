// review status:unreviewed

/** An add-wins set (AWSet) delta of a set-type field, applied to the stored array and to the cached one. */
export type ArrayDelta = { add: string[]; remove: string[] };

/** Whether a value is an `ArrayDelta`. */
export function isArrayDelta(value: unknown): value is ArrayDelta {
  return value != null && typeof value === 'object' && 'add' in value && 'remove' in value && Array.isArray(value.add) && Array.isArray(value.remove);
}

/** Removes first, then appends. Order is preserved and repeated applications are idempotent. */
export function applyArrayDelta(current: string[], delta: ArrayDelta): string[] {
  const removeSet = new Set(delta.remove);
  const filtered = current.filter((id) => !removeSet.has(id));
  const existingSet = new Set(filtered);
  const toAdd = delta.add.filter((id) => {
    if (existingSet.has(id)) return false;
    existingSet.add(id);
    return true;
  });
  return [...filtered, ...toAdd];
}
