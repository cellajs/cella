import type { z } from '@hono/zod-openapi';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { updateStamps } from '#/db/utils/stamps';
import { type UnsubscribeCategory, verifyCategoryToken } from '#/modules/notification/helpers/category-token';
import { defaultPreferences } from '#/modules/notification/notification-db';
import { updatePreferences } from '#/modules/notification/notification-queries';
import type { updatePreferencesBodySchema } from '#/modules/notification/notification-schema';
import { findUserById, updateUser } from '#/modules/user/user-queries';

type Preferences = z.infer<typeof updatePreferencesBodySchema>;

const categoryPreferences = {
  digest: (enabled) => ({ digest: enabled ? defaultPreferences.digest : 'off' }),
  mention: (enabled) => ({ mentionEmails: enabled }),
  comment: (enabled) => ({ commentEmails: enabled }),
} satisfies Record<Exclude<UnsubscribeCategory, 'newsletter'>, (enabled: boolean) => Preferences>;

interface EmailCategoryInput {
  userId: string;
  category: UnsubscribeCategory;
  token: string;
  /** False unsubscribes; true undoes the unsubscribe from the page that confirmed it. */
  enabled: boolean;
}

/**
 * Turns one email category off or back on from an emailed link, without a session.
 * The token is an HMAC over `userId:category`: it authorizes only that category of that user.
 * @throws AppError 403 `unsubscribe_failed` for a token of another user or category.
 * @throws AppError 404 `not_found` for a deleted user.
 */
export async function setEmailCategoryOp(ctx: DbContext, { userId, category, token, enabled }: EmailCategoryInput) {
  if (!verifyCategoryToken(userId, category, token)) throw new AppError(403, 'unsubscribe_failed', 'warn', { entityType: 'user' });

  const user = await findUserById(ctx, { id: userId });
  if (!user) throw new AppError(404, 'not_found', 'warn', { entityType: 'user' });

  if (category === 'newsletter') {
    // The user acts through their own link.
    await updateUser(ctx, { id: user.id, values: { newsletter: enabled, ...updateStamps(user.id) } });
  } else {
    await updatePreferences(ctx, { userId: user.id, values: categoryPreferences[category](enabled) });
  }
}
