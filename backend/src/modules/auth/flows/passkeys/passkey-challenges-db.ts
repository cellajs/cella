// review:unreviewed

import { index, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { timestampColumns } from '#/db/utils/timestamp-columns';
import { usersTable } from '#/modules/user/user-db';

/** Challenge purpose; a response only matches a challenge with the same purpose. */
const passkeyChallengePurposes = ['registration', 'authentication', 'mfa', 'step-up'] as const;
export type PasskeyChallengePurpose = (typeof passkeyChallengePurposes)[number];

/**
 * Pending WebAuthn challenges stored as hashes; the nightly retention run deletes expired rows.
 * Verifying a response deletes its row, pass or fail, preventing replay even from a copied cookie.
 */
export const passkeyChallengesTable = defineTable(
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
