// review status:unreviewed

import { nanoid } from 'shared/utils/nanoid';
import slugify from 'slugify';
import { maxLength } from '#/db/utils/constraints';

/** Room for the random suffixes of `generateUniqueSlugs`: a slug from the longest name still fits its column. */
const suffixRoom = 18;

/** The name in the characters a slug may hold; empty for a name with none of them, e.g. in Chinese characters. */
export const slugFromName = (name: string) =>
  slugify(name, { lower: true, strict: true })
    .slice(0, maxLength.field - suffixRoom)
    .replace(/-+$/, '');

const emailSlugSuffixLength = 6;

/**
 * A new account's default slug; its random suffix keeps a slug check from telling whether an account holds an address.
 * @returns Empty when the part before the `@` has no slug characters, for `generateUniqueSlugs` to fill.
 */
export const slugFromEmail = (email: string) => {
  // Cut so that `generateUniqueSlugs`, which cuts a name at its suffix room, keeps the random part.
  const base = slugFromName(email.split('@')[0])
    .slice(0, maxLength.field - suffixRoom - emailSlugSuffixLength - 1)
    .replace(/-+$/, '');
  return base && `${base}-${nanoid(emailSlugSuffixLength)}`;
};

/** A display name from the part before the `@`, for an address whose holder gave none. */
export const displayNameFromEmail = (email: string) => {
  const [localPart] = email.split('@');
  const words = localPart
    .split('+')[0]
    .split(/[._-]+/)
    .filter(Boolean);
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || localPart;
};
