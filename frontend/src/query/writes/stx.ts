import type { StxBase } from 'sdk';
import { formatHlc } from 'shared/sync/hlc';
import { uuidv7 } from 'uuidv7';

/** Unique per browser tab, generated once per page load: carried as `stx.sourceId` and compared for echo checks on stream changes. */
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
 * HLC timestamps per changed scalar field; AWSet fields are commutative and need none. Build it when the edit is made, into the
 * variables: an update that pauses offline is flagged `replayed` by the query client and arbitrated by these timestamps, while a live
 * edit is ordered by server arrival, so a skewed device clock cannot lose it.
 */
export function createStxForUpdate(scalarFieldNames: string[] = []): StxBase {
  return { mutationId: uuidv7(), sourceId, fieldTimestamps: createFieldTimestamps(scalarFieldNames) };
}

/** Deletes carry no field timestamps either, so they share the create stx. */
export const createStxForDelete = createStxForCreate;
