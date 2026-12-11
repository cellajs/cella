// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { updateStamps } from '#/db/utils/stamps';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteReplacedImages } from '#/modules/attachment/operations/delete-replaced-images';
import { slugIsFree } from '#/modules/entities/operations/check-slug';
import type { systemUserUpdateBodySchema } from '#/modules/system/system-schema';
import { nameAfterUpdate } from '#/modules/user/helpers/name-after-update';
import { findServedUserById, findUserById, updateUser } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

type UpdateUserInput = z.infer<typeof systemUserUpdateBodySchema>;

/**
 * A system admin's update of any user; returns the user with their activity times.
 * @throws AppError 404 `not_found` for an unknown id, 409 `slug_exists` for a slug another user holds.
 */
export async function updateUserOp(ctx: UserContext, id: string, input: UpdateUserInput) {
  const user = ctx.var.user;

  // Also answers a user deleted while this request runs: the update or the last read then matches no row.
  const missing = () => new AppError(404, 'not_found', 'warn', { entityType: 'user', meta: { user: id } });

  const targetUser = await findUserById(ctx, { id });
  if (!targetUser) throw missing();

  const { bannerUrl, description, givenName, familyName, thumbnailUrl, slug } = input;

  if (slug && slug !== targetUser.slug) {
    const isFree = await slugIsFree(ctx, slug, { entityType: 'user' });
    if (!isFree) throw new AppError(409, 'slug_exists', 'warn', { entityType: 'user', meta: { slug } });
  }

  const values = {
    bannerUrl,
    description,
    givenName,
    familyName,
    thumbnailUrl,
    slug,
    name: nameAfterUpdate(targetUser, { givenName, familyName, slug }),
    ...updateStamps(user.id),
  };
  if (!(await updateUser(ctx, { id: targetUser.id, values }))) throw missing();
  invalidateCache.user(targetUser.id);
  await deleteReplacedImages({ holder: { userId: targetUser.id }, before: targetUser, after: { thumbnailUrl, bannerUrl } });
  log.info('User updated', { userId: targetUser.id });

  // Re-select to include the activity times of the user's actors row
  const served = await findServedUserById(ctx, { id: targetUser.id });
  if (!served) throw missing();
  return served;
}
