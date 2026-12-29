// review:unreviewed

import type { ChannelEntityType } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext, TenantDbContext } from '#/core/context';
import { type SlugLookup, slugTaken } from '#/modules/entities/entities-queries';
import type { RejectionState } from '#/utils/rejection-state';

/** The slug scope of a channel type: an organization's slug is its name in the URL, a channel below it stays private to the organization. */
const channelSlugLookup = (entityType: ChannelEntityType, organizationId: string): SlugLookup =>
  entityType === 'organization' ? { entityType } : { entityType, organizationId };

/** Checks whether a slug is available in the lookup scope. */
export async function checkSlugOp(ctx: DbContext, slug: string, lookup: SlugLookup): Promise<{ available: boolean }> {
  return { available: await slugIsFree(ctx, slug, lookup) };
}

/** Returns true if `slug` is unused within the lookup scope. */
export async function slugIsFree(ctx: DbContext, slug: string, lookup: SlugLookup) {
  return !(await slugTaken(ctx, { ...lookup, slug }));
}

/**
 * Splits create items into those with a free slug in the slug scope of `entityType` and rejects taken slugs as `slug_exists`.
 * @public
 */
export async function keepItemsWithFreeSlug<T extends { id: string; slug: string }>(ctx: TenantDbContext, entityType: ChannelEntityType, items: T[]) {
  const lookup = channelSlugLookup(entityType, ctx.var.organizationId);
  const taken = new Set<string>();
  await Promise.all(
    items.map(async ({ slug }) => {
      if (await slugTaken(ctx, { ...lookup, slug })) taken.add(slug);
    }),
  );
  const rejectedIds = items.filter((item) => taken.has(item.slug)).map(({ id }) => id);
  // Omit empty reason keys because clients inspect them to select error messages.
  const rejectionState: RejectionState = { rejectedIds, rejectionReasons: rejectedIds.length ? { slug_exists: rejectedIds } : {} };
  return { items: items.filter((item) => !taken.has(item.slug)), rejectionState };
}

/**
 * Rejects a channel slug update if another row in the slug scope of `row`, inside the context's organization, uses `slug`; skips querying when unchanged.
 * @throws AppError 409 (`slug_exists`).
 * @public
 */
export async function requireSlugFree(ctx: TenantDbContext, row: { entityType: ChannelEntityType; slug: string }, slug: string | undefined) {
  if (!slug || slug === row.slug) return;
  const { entityType } = row;
  if (await slugTaken(ctx, { ...channelSlugLookup(entityType, ctx.var.organizationId), slug })) {
    throw new AppError(409, 'slug_exists', 'warn', { entityType, meta: { slug } });
  }
}
