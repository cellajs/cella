// review:unreviewed

import { nanoid } from 'shared/utils/nanoid';
import type { DbContext } from '#/core/context';
import type { SlugLookup } from '#/modules/entities/entities-queries';
import { slugIsFree } from '#/modules/entities/operations/check-slug';
import { slugFromName } from '#/utils/slug';

// Minimum slug length accepted by `validSlugSchema`.
const minSlugLength = 2;

const pickUniqueSlug = async (ctx: DbContext, baseSlug: string, lookup: SlugLookup, taken: Set<string>): Promise<string> => {
  const isFree = async (slug: string) => !taken.has(slug) && (await slugIsFree(ctx, slug, lookup));

  if (baseSlug.length >= minSlugLength && (await isFree(baseSlug))) return baseSlug;

  const kebabType = lookup.entityType.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const withSuffix = `${baseSlug || kebabType}-${nanoid(6)}`;
  if (await isFree(withSuffix)) return withSuffix;

  // Final fallback uses enough entropy that collisions are not expected.
  return `${withSuffix}-${nanoid(10)}`;
};

/**
 * Generates unique valid slugs for `names`, appending a random suffix when too short or already taken.
 * Concurrent requests may still race on the unique index at insert time.
 * @param lookup - Scope for uniqueness (a channel type below the organization with its organization, or `organization` or `user` across tenants).
 * @returns Slugs aligned with `names`.
 */
export const generateUniqueSlugs = async (ctx: DbContext, names: string[], lookup: SlugLookup): Promise<string[]> => {
  const taken = new Set<string>();
  const slugs: string[] = [];
  for (const name of names) {
    const slug = await pickUniqueSlug(ctx, slugFromName(name), lookup, taken);
    taken.add(slug);
    slugs.push(slug);
  }
  return slugs;
};
