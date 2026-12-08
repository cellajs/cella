import * as Y from 'yjs';

/** Base state plus log payloads merged once; null when there is nothing at all. */
export function mergeState(base: Uint8Array | null, payloads: Uint8Array[]): Uint8Array | null {
  const parts = base && base.length > 0 ? [base, ...payloads] : payloads;
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  return Y.mergeUpdates(parts);
}

/** Drops the content of deleted items, which `Y.mergeUpdates` keeps; structs waiting on a missing dependency stay. */
export function collectGarbage(state: Uint8Array): Uint8Array {
  const doc = new Y.Doc({ gc: true });
  try {
    Y.applyUpdate(doc, state);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * Merges `base` and `rows`, leaving out a row that will not merge: one bad row never blocks the rows logged after it.
 * `base` is trusted: compaction and seeding alone write it.
 */
export function mergeLog<Row extends { payload: Uint8Array }>(
  base: Uint8Array | null,
  rows: readonly Row[],
): { state: Uint8Array | null; accepted: readonly Row[]; rejected: Row[] } {
  const payloads = rows.map((row) => row.payload);
  try {
    return { state: mergeState(base, payloads), accepted: rows, rejected: [] };
  } catch {
    // Merge one at a time to find the row that throws.
  }
  let state = base && base.length > 0 ? base : null;
  const accepted: Row[] = [];
  const rejected: Row[] = [];
  for (const row of rows) {
    try {
      state = state ? Y.mergeUpdates([state, row.payload]) : row.payload;
      accepted.push(row);
    } catch {
      rejected.push(row);
    }
  }
  return { state, accepted, rejected };
}

/** Classifies an inbound update; a client's Step2 reply that holds nothing the server lacks is `empty`. */
export function classifyUpdate(update: Uint8Array): 'malformed' | 'empty' | 'update' {
  try {
    const { structs, ds } = Y.decodeUpdate(update);
    return structs.length === 0 && ds.clients.size === 0 ? 'empty' : 'update';
  } catch {
    return 'malformed';
  }
}
