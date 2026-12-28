// review:unreviewed

import { isDeepStrictEqual } from 'node:util';

/** The fields whose value differs from the stored one: an equal array or object, in any key order, is no change. */
export function filterNoOpFields<T extends Record<string, unknown>>(stored: Record<string, unknown>, incoming: T): Partial<T> {
  const changed: Partial<T> = {};
  for (const key in incoming) {
    if (!isDeepStrictEqual(stored[key], incoming[key])) changed[key] = incoming[key];
  }
  return changed;
}
