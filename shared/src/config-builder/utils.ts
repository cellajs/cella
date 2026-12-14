// review:reviewed by:flipvanhaaren (2026-12-12, 2af61920)

import { isRecord } from '../utils/as-record.ts';
import type { DeepPartial } from './types.ts';

const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);

/** Deep-merges `sources` into `target` and returns the mutated `target`; an array replaces the target's. */
export function mergeDeep<T extends {}, U extends DeepPartial<T>>(target: T, ...sources: U[]) {
  if (!sources.length) return target;
  const source = sources.shift();

  if (isRecord(target) && isRecord(source)) {
    const into: Record<string, unknown> = target;
    for (const [key, value] of Object.entries(source)) {
      if (forbiddenKeys.has(key)) continue;
      if (!isRecord(value)) {
        into[key] = value;
        continue;
      }
      const nested = into[key];
      into[key] = mergeDeep(isRecord(nested) ? nested : {}, value);
    }
  }

  return mergeDeep(target, ...sources);
}

/** A record with an entry per key, its value computed by `valueFn`. */
export function recordFromKeys<K extends string, V>(keys: readonly K[], valueFn: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, valueFn(key)])) as Record<K, V>;
}

/** Object.entries with key literal types preserved. */
export function typedEntries<T extends Record<string, unknown>>(obj: T): [keyof T & string, T[keyof T]][] {
  return Object.entries(obj) as [keyof T & string, T[keyof T]][];
}

/** Narrows to the non-empty tuple drizzle and zod demand for enum columns. Throws when empty. */
export function nonEmpty<T>(values: readonly T[]): readonly [T, ...T[]] {
  if (values.length === 0) throw new Error('nonEmpty: expected at least one element');
  return values as readonly [T, ...T[]];
}
