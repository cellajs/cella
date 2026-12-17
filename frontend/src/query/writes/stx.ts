// review:unreviewed

import type { StxBase } from 'sdk';
import { formatHlc } from 'shared/sync/hlc';
import { uuidv7 } from 'uuidv7';

/** Unique per page load; carried as `stx.sourceId` to recognize this browser tab's echoes on the stream. */
export const sourceId = uuidv7();

let lastTimestamp = 0;
let lastCounter = 0;

/** Format `millis:counter:source`; lexicographic comparison gives causal ordering. */
function createHLC(): string {
  const now = Date.now();
  if (now > lastTimestamp) {
    lastTimestamp = now;
    lastCounter = 0;
  } else {
    lastCounter++;
  }
  return formatHlc(lastTimestamp, lastCounter, sourceId);
}

/** Every field of one mutation shares a single HLC, making the update atomic. */
function createFieldTimestamps(fieldNames: string[]): Record<string, string> {
  if (fieldNames.length === 0) return {};
  const hlc = createHLC();
  return Object.fromEntries(fieldNames.map((name) => [name, hlc]));
}

/** Creates carry no field timestamps: the server assigns the initial values. */
export const createStxForCreate = (): StxBase => ({ mutationId: uuidv7(), sourceId, fieldTimestamps: {} });

/**
 * Build it when the edit is made: an update that pauses offline is arbitrated by its per-field HLC timestamps.
 * An online write is ordered by server arrival: a skewed device clock cannot lose it.
 */
export function createStxForUpdate(scalarFieldNames: string[] = []): StxBase {
  return { mutationId: uuidv7(), sourceId, fieldTimestamps: createFieldTimestamps(scalarFieldNames) };
}

/** Deletes carry no field timestamps either, so they share the create stx. */
export const createStxForDelete = createStxForCreate;
