// review:unreviewed

import { z } from 'zod';

/** The sync envelope as a product row stores it; the API's `StxBase` adds the HLC format and a key bound for a request. */
export const stxSchema = z.object({
  mutationId: z.string().max(36).describe('Unique mutation ID'),
  sourceId: z.string().max(64).describe('Tab/instance identifier for echo prevention'),
  // A row whose stx holds no HLC timestamps reads as one with none.
  fieldTimestamps: z.record(z.string(), z.string()).default({}),
  replayed: z.boolean().optional().describe('Set on a paused offline mutation being replayed: its field timestamps then arbitrate as intent time'),
});
