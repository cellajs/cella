// review:unreviewed

import { jsonb } from 'drizzle-orm/pg-core';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** When each scalar field was last edited, which orders later edits of it; a created row holds no field times. */
export const stxColumns = {
  stx: jsonb()
    .$type<StxBase>()
    .notNull()
    .$defaultFn(() => ({ fieldTimestamps: {} })),
};
