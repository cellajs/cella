// review status:unreviewed

import { index, snakeCase, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import type { UserId } from '#/db/utils/ids';
import { timestampColumns } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/** What a challenge is for; a response answers only a challenge of its own purpose. */
const passkeyChallengePurposes = ['registration', 'authentication', 'mfa', 'step-up'] as const;
export type PasskeyChallengePurpose = (typeof passkeyChallengePurposes)[number];

/**
 * WebAuthn challenges issued and not answered yet, stored as hashes; the nightly retention run drops expired rows.
 * Verifying a response deletes its row, pass or fail: a challenge is answered once, even from a copied cookie.
 */
export const passkeyChallengesTable = snakeCase.table(
  'passkey_challenges',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    challengeHash: varchar({ length: 64 }).notNull(),
    purpose: varchar({ enum: passkeyChallengePurposes }).notNull(),
    /** The account the challenge is for; null when none is known, e.g. for a sign-in. */
    userId: uuid()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    createdAt: timestampColumns.createdAt,
    expiresAt: timestampColumns.expiresAt,
  },
  (table) => [
    uniqueIndex('passkey_challenges_challenge_hash_idx').on(table.challengeHash),
    index('passkey_challenges_expires_at_idx').on(table.expiresAt),
  ],
);
