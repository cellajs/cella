// review:unreviewed

import { z } from 'zod';

/** When each scalar field of a product row was last edited, as the row stores it; the API's `StxBase` adds a key bound for a request. */
export const stxSchema = z.object({
  // Epoch milliseconds. A row whose stx holds no field times reads as one with none.
  fieldTimestamps: z.record(z.string(), z.number()).default({}),
});
