// review status:unreviewed

import type { UserModel } from '#/modules/user/user-db';

type NameFields = Pick<UserModel, 'givenName' | 'familyName' | 'slug'>;

/**
 * The display name after an update; the slug stands in when both names are empty, also when only the slug changes.
 * @returns undefined when the update sets no name, and no slug for a user without names.
 */
export const nameAfterUpdate = (stored: NameFields, update: Partial<NameFields>): string | undefined => {
  if (update.givenName === undefined && update.familyName === undefined) return stored.givenName || stored.familyName ? undefined : update.slug;
  const { givenName = stored.givenName, familyName = stored.familyName, slug = stored.slug } = update;
  return [givenName, familyName].filter(Boolean).join(' ') || slug;
};
