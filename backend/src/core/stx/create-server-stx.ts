// review:unreviewed

import { uuidv7 } from 'uuidv7';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** The stx of a write made on the server: without field timestamps, `resolveFieldOps` orders it by arrival. */
export const createServerStx = (): StxBase => ({ mutationId: uuidv7(), sourceId: 'server', fieldTimestamps: {} });
