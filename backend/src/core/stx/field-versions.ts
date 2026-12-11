// review status:unreviewed

import { isDeepStrictEqual } from 'node:util';
import { compareHLC, isBeyondClockSkew, isValidHLC } from '#/core/stx/hlc';

/** The fields whose value differs from the stored one: an equal array or object, in any key order, is no change. */
export function filterNoOpFields<T extends Record<string, unknown>>(stored: Record<string, unknown>, incoming: T): Partial<T> {
  const changed: Partial<T> = {};
  for (const key in incoming) {
    if (!isDeepStrictEqual(stored[key], incoming[key])) changed[key] = incoming[key];
  }
  return changed;
}

/** Per-field LWW by HLC; a stored stamp that is malformed or beyond the clock skew bound always loses. */
export function resolveFieldConflicts(
  incomingFields: Record<string, unknown>,
  incomingTimestamps: Record<string, string>,
  storedTimestamps: Record<string, string>,
): Record<string, unknown> {
  const acceptedFields: Record<string, unknown> = {};

  for (const field of Object.keys(incomingFields)) {
    const incomingHLC = incomingTimestamps[field];
    const storedHLC = storedTimestamps[field];

    if (!incomingHLC) throw new Error(`Missing HLC timestamp for scalar field "${field}"`);
    if (!storedHLC || !isValidHLC(storedHLC) || isBeyondClockSkew(storedHLC) || compareHLC(incomingHLC, storedHLC) > 0) {
      acceptedFields[field] = incomingFields[field];
    }
  }

  return acceptedFields;
}
