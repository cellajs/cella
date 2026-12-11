// review status:unreviewed

import { snakeCase, text, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { maxLength } from '#/db/utils/constraints';
import { timestampColumns } from '#/db/utils/timestamp-columns';

/** `next` is published before it signs; `current` signs; `previous` stays published for the tokens it signed. */
const signingKeyStatuses = ['next', 'current', 'previous'] as const;

/**
 * RS256 keypairs that sign OAuth access tokens; the private JWK is encrypted at rest with `data-encryption.ts`.
 * Public keys derive from the private JWK: only a row written with the encryption key can verify a token.
 */
export const signingKeysTable = snakeCase.table(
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
    // One key per status, even under races at first boot or during a rollout.
    uniqueIndex('signing_keys_one_per_status_idx').on(table.status),
  ],
);

export type SigningKeyModel = typeof signingKeysTable.$inferSelect;
