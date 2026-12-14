// review:unreviewed

/** Object.keys with the object's key type. */
export const objectKeys = <T extends object>(obj: T) => Object.keys(obj) as Array<keyof T>;

/** Object.entries with each key paired with its own value type. */
export const objectEntries = <T extends Record<string, unknown>>(obj: T) => Object.entries(obj) as { [K in keyof T]: [K, T[K]] }[keyof T][];

/** A record with an entry per key, its value computed by `valueFn`. */
export function recordFromKeys<K extends string, V>(keys: readonly K[], valueFn: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, valueFn(key)])) as Record<K, V>;
}
