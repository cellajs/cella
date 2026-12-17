// review:unreviewed

import { uuidv7 } from 'uuidv7';
import { isArrayDelta } from '#/core/stx/array-delta';
import { generateServerHLC } from '#/core/stx/hlc';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** Trusted server mutation metadata, with field timestamps left to `resolveServerFieldOps`. */
export const createServerStx = (): StxBase => ({ mutationId: uuidv7(), sourceId: 'server', fieldTimestamps: {} });

/** Gives each scalar field of `ops` an HLC timestamp: a body built on the server must pass the update schema's timestamp check. */
export function createServerStxWithTimestamps(ops: Record<string, unknown>): StxBase {
  const stx = createServerStx();
  const scalarFields = Object.keys(ops).filter((field) => !isArrayDelta(ops[field]));
  if (scalarFields.length === 0) return stx;
  const timestamp = generateServerHLC(stx.sourceId);
  return { ...stx, fieldTimestamps: Object.fromEntries(scalarFields.map((field) => [field, timestamp])) };
}
