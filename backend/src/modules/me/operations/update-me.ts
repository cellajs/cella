// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { updateStamps } from '#/db/utils/stamps';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { slugIsFree } from '#/modules/entities/operations/check-slug';
import { deleteReplacedImages } from '#/modules/entities/operations/delete-replaced-images';
import type { updateMeBodySchema } from '#/modules/me/me-schema';
import { nameAfterUpdate } from '#/modules/user/helpers/name-after-update';
import { requireSignedInUser } from '#/modules/user/operations/require-signed-in-user';
import { updateUser } from '#/modules/user/user-queries';

/**
 * Updates the user's own profile and preferences, merging `userFlags` into the stored flags.
 * @throws AppError 403 `anonymous_session_restricted` for a new slug in an anonymous session, 409 `slug_exists` for a slug another user holds.
 */
export async function updateMeOp(ctx: UserContext, input: z.infer<typeof updateMeBodySchema>) {
  const user = ctx.var.user;

  const { slug, givenName, familyName } = input;

  if (slug && slug !== user.slug) {
    // Anyone takes an anonymous account: the lookup would tell it which slugs exist.
    if (ctx.var.session.authMethod === 'anonymous') throw new AppError(403, 'anonymous_session_restricted', 'warn', { entityType: 'user' });
    const isFree = await slugIsFree(ctx, slug, { entityType: 'user' });
    if (!isFree) throw new AppError(409, 'slug_exists', 'warn', { entityType: 'user', meta: { slug } });
  }

  const values = { ...input, name: nameAfterUpdate(user, { givenName, familyName, slug }), ...updateStamps(user.id) };
  await updateUser(ctx, { id: user.id, values });
  invalidateCache.user(user.id);
  await deleteReplacedImages({ holder: { userId: user.id }, before: user, after: input });

  return requireSignedInUser(ctx);
}
