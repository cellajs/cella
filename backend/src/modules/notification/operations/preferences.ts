// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { UserContext } from '#/core/context';
import { defaultPreferences } from '#/modules/notification/notification-db';
import { findPreferences, updatePreferences } from '#/modules/notification/notification-queries';
import { preferencesSchema, type UpdatePreferencesInput } from '#/modules/notification/notification-schema';
import { pick } from '#/utils/pick';

type Preferences = z.infer<typeof preferencesSchema>;

const toResponse = (row: Preferences): Preferences => pick(row, preferencesSchema.keyof().options);

/** The caller's email and digest preferences; the defaults for a user who never saved any. */
export async function getNotificationPreferencesOp(ctx: UserContext): Promise<Preferences> {
  return toResponse((await findPreferences(ctx, { userId: ctx.var.user.id })) ?? defaultPreferences);
}

/** Partial update: only the keys in the body are written, so a tab that predates a preference cannot reset it. */
export async function updateNotificationPreferencesOp(ctx: UserContext, input: UpdatePreferencesInput): Promise<Preferences> {
  return toResponse(await updatePreferences(ctx, { userId: ctx.var.user.id, values: input }));
}
