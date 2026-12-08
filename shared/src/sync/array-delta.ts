/** An AWSet (add-wins set) delta of a set-type field: the backend applies it to the stored array, the client to the cached one. */
export type ArrayDelta = { add: string[]; remove: string[] };

/** Runtime check: is this value a set delta (`{ add, remove }`, both arrays)? */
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
