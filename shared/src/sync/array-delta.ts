/** An add-wins set (AWSet) delta of a set-type field; an optimistic update writes the full array. */
export type ArrayDelta = { add: string[]; remove: string[] };

/** Whether a value is an `ArrayDelta`. */
export function isArrayDelta(value: unknown): value is ArrayDelta {
  return value != null && typeof value === 'object' && 'add' in value && 'remove' in value && Array.isArray(value.add) && Array.isArray(value.remove);
}
