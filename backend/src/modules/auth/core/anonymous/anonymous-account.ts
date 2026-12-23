// review:unreviewed

import type { DbContext, RequestContext } from '#/core/context';
import { anonymousAddressOf } from '#/modules/auth/core/anonymous/anonymous-address';
import { setUserSession } from '#/modules/auth/core/sessions/operations/create-session';
import type { UserModel } from '#/modules/user/user-db';
import { insertUsers } from '#/modules/user/user-queries';

interface InsertAnonymousUserOpts {
  id: string;
  name: string;
  slug: string;
  givenName?: string;
  familyName?: string;
}

/** Inserts an unproven account; only its anonymous session signs it in, and it collects no invitation. */
export const insertAnonymousUser = async (ctx: DbContext, { id, name, slug, givenName, familyName }: InsertAnonymousUserOpts) => {
  const [user] = await insertUsers(ctx, {
    users: [{ id, name, givenName, familyName, slug, email: anonymousAddressOf(id) }],
  });
  return user;
};

/** Signs in to an anonymous account; beyond its tenant routes, the session reaches only routes with `xAnonymous`. */
export const startAnonymousSession = (ctx: RequestContext, user: UserModel, { expiresAt }: { expiresAt: string }) =>
  setUserSession(ctx, user, 'anonymous', { expiresAt });
