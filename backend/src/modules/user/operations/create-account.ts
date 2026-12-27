// review:unreviewed

import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { extractPgError } from '#/lib/error-handler';
import { generateUniqueSlugs } from '#/modules/entities/operations/generate-unique-slugs';
import type { EmailProof } from '#/modules/user/emails-db';
import { collectEmailInvitations } from '#/modules/user/operations/collect-email-invitations';
import type { InsertUserModel, UserModel } from '#/modules/user/user-db';
import { insertEmail, insertUsers } from '#/modules/user/user-queries';

/** Matches by prefix: the constraint suffix is `_key` from Postgres, `_unique` from older schemas. */
const isAddressConstraint = (constraint = '') => /^(users|emails)_email_/.test(constraint);

interface CreateAccountOpts {
  /** Holds no avatar: a picture hosted elsewhere is never stored. Avatars come from the app's own CDN only. */
  newUser: Pick<InsertUserModel, 'slug' | 'email' | 'name' | 'givenName' | 'familyName'>;
  via: EmailProof;
}

/**
 * Creates an account with its email row for a proven inbox, in the enclosing transaction.
 * No path creates an account without a proof: an unproven account would hold its address hostage for good.
 * @throws AppError 409 `email_exists` when the address is taken.
 */
export const createAccount = async (ctx: DbContext, { newUser, via }: CreateAccountOpts): Promise<UserModel> => {
  const [slug] = await generateUniqueSlugs(ctx, [newUser.slug], { entityType: 'user' });

  try {
    const normalizedEmail = newUser.email.toLowerCase().trim();

    const [user] = await insertUsers(ctx, {
      users: [
        {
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

    // A taken address never gets here: the users insert above already failed on its unique email.
    await insertEmail(ctx, { userId: user.id, email: normalizedEmail, via });
    await collectEmailInvitations(ctx, { userId: user.id, email: normalizedEmail });

    return user;
  } catch (error) {
    const pgError = extractPgError(error);
    const addressTaken = pgError?.code === '23505' && isAddressConstraint(pgError.constraint);
    if (addressTaken) throw new AppError(409, 'email_exists', 'warn');
    throw error;
  }
};
