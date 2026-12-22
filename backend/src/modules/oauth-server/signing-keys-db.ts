// review:unreviewed

import { text, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { timestampColumns } from '#/db/utils/timestamp-columns';

/** `next` is published before it signs; `current` signs; `previous` stays published for the tokens it signed. */
const signingKeyStatuses = ['next', 'current', 'previous'] as const;

/** Encrypted RS256 signing keypairs for OAuth and LTI tokens; public keys are derived from the decrypted private JWK. */
export const signingKeysTable = defineTable(
  'signing_keys',
  {
    /** The `kid` in every token header. */
    id: varchar({ length: maxLength.field }).primaryKey(),
    alg: varchar({ length: 16 }).notNull().default('RS256'),
    status: varchar({ enum: signingKeyStatuses }).notNull(),
    privateJwk: text().notNull(),
    createdAt: timestampColumns.createdAt,
  },
  (table) => [
    // Enforce one key per status across concurrent startups and rollouts.
    uniqueIndex('signing_keys_one_per_status_idx').on(table.status),
  ],
);

export type SigningKeyModel = typeof signingKeysTable.$inferSelect;
