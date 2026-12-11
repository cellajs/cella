// review status:unreviewed

import { advanceClock } from '#/core/stx/hlc';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** The stx stored with a write: only `acceptedFieldNames` take the incoming field timestamps. */
export function buildStx(stx: StxBase, entity?: { stx: StxBase }, acceptedFieldNames?: string[]): StxBase {
  const existingTimestamps = entity?.stx.fieldTimestamps ?? {};
  const incomingTimestamps = stx.fieldTimestamps;

  for (const ts of Object.values(incomingTimestamps)) advanceClock(ts);

  const mergedTimestamps: Record<string, string> = { ...existingTimestamps };
  for (const field of acceptedFieldNames ?? []) {
    if (incomingTimestamps[field]) mergedTimestamps[field] = incomingTimestamps[field];
  }

  return { mutationId: stx.mutationId, sourceId: stx.sourceId, fieldTimestamps: mergedTimestamps };
}
