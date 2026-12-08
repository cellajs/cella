import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { UserId } from '#/db/utils/ids';
import { extractPgError } from '#/lib/error';
import { generateUniqueSlugs } from '#/modules/entities/operations/generate-unique-slugs';
import type { EmailProof } from '#/modules/user/emails-db';
import { claimEmailForUser } from '#/modules/user/operations/claim-email';
import type { InsertUserModel, UserModel } from '#/modules/user/user-db';
import { insertEmail, insertUsers } from '#/modules/user/user-queries';

/**
 * A unique violation on a user's address, on `users.email` or `emails.email`. Matched on the table and column part of
 * the constraint name, since the suffix differs between databases (`_key` from Postgres, `_unique` from older schemas).
 */
const isAddressConstraint = (constraint = '') => /^(users|emails)_email_/.test(constraint);

interface CreateAccountOpts {
  /**
   * What a sign-up may set on the new account. A provider's avatar is left out on purpose: avatars are served from
   * the app's own CDN only, so a profile picture hosted elsewhere is never stored.
   */
  newUser: Pick<InsertUserModel, 'slug' | 'email' | 'name' | 'givenName' | 'familyName'>;
  /** The id another party named the person by first (an authenticator's subject): a person has one id everywhere. */
  id?: UserId;
  /** What proved the inbox before the account is created: a magic-link click, or a provider's verification mail. */
  via: EmailProof;
}

/**
 * Creates an account for a proven inbox, in the caller's transaction: the user, its email row verified `via` the
 * proof, and the invitations waiting for the address bound to it. No path creates an account without a proof: an
 * unproven account would hold its address hostage, and nothing sweeps such accounts up.
 * @throws AppError 409 `email_exists` when the address is taken.
 */
export const createAccount = async (ctx: DbContext, { newUser, via, id }: CreateAccountOpts): Promise<UserModel> => {
  const [slug] = await generateUniqueSlugs(ctx, [newUser.slug], { entityType: 'user' });

  try {
    const normalizedEmail = newUser.email.toLowerCase().trim();

    const [user] = await insertUsers(ctx, {
      users: [
        {
          id,
          slug,
          givenName: newUser.givenName,
          // Providers assert an empty string for a missing family name; the column holds null for "none".
          familyName: newUser.familyName || null,
          email: normalizedEmail,
          name: newUser.name,
          languageCode: appConfig.defaultLanguageCode,
        },
      ],
    });

    // The account's one email row, proven at creation. A taken address never gets here: the users insert above
    // already failed on its unique email.
    await insertEmail(ctx, { userId: user.id, email: normalizedEmail, via });
    await claimEmailForUser(ctx, { userId: user.id, email: normalizedEmail });

    return user;
  } catch (error) {
    // A taken address is the one conflict to name here. Anything else (a failed claim, a slug race, bad input) is
    // thrown as it is.
    const pgError = extractPgError(error);
    const addressTaken = pgError?.code === '23505' && isAddressConstraint(pgError.constraint);
    if (addressTaken) throw new AppError(409, 'email_exists', 'warn');
    throw error;
  }
};
