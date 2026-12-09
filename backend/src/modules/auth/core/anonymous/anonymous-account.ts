import type { Context } from 'hono';
import type { UserFlags } from 'shared';
import type { DbContext, Env } from '#/core/context';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import type { UserModel } from '#/modules/user/user-db';
import { insertUsers } from '#/modules/user/user-queries';

/** RFC 2606 reserves `.invalid`: an anonymous account's placeholder address resolves nowhere. */
const anonymousAddressDomain = 'anonymous.invalid';

interface InsertAnonymousUserOpts {
  id: string;
  name: string;
  slug: string;
  givenName?: string;
  familyName?: string;
  userFlags?: Partial<UserFlags>;
}

/** Inserts an account without an identity; only its anonymous session signs it in, and it claims no invitation. */
export const insertAnonymousUser = async (ctx: DbContext, { id, name, slug, givenName, familyName, userFlags }: InsertAnonymousUserOpts) => {
  const [user] = await insertUsers(ctx, {
    users: [{ id, name, givenName, familyName, slug, email: `${id}@${anonymousAddressDomain}`, userFlags }],
  });
  return user;
};

/** Signs in to an anonymous account; beyond its tenant routes, the session reaches only routes with `xAnonymous`. */
export const startAnonymousSession = (ctx: Context<Env>, user: UserModel, { expiresAt }: { expiresAt: string }) =>
  setUserSession(ctx, user, 'anonymous', 'regular', { expiresAt });
