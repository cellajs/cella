import type { StxBase } from 'sdk';
import { uuidv7 } from 'uuidv7';
import { createFieldTimestamps, sourceId } from '~/query/offline/hlc';

/** Creates carry no field timestamps: the server assigns the initial values. */
export const createStxForCreate = (): StxBase => ({ mutationId: uuidv7(), sourceId, fieldTimestamps: {} });

/**
 * Build it when the edit is made: an update that pauses offline is arbitrated by its per-field HLC timestamps.
 * A live edit is ordered by server arrival: a skewed device clock cannot lose it.
 */
export function createStxForUpdate(scalarFieldNames: string[] = []): StxBase {
  return { mutationId: uuidv7(), sourceId, fieldTimestamps: createFieldTimestamps(scalarFieldNames) };
}

/** Deletes carry no field timestamps either, so they share the create stx. */
export const createStxForDelete = createStxForCreate;
