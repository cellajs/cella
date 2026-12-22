// review:unreviewed

import type { ChannelEntityType } from 'shared';
import type { DbContext, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type SlugLookup, slugTaken } from '#/modules/entities/entities-queries';
import type { RefusalState } from '#/utils/batch-refusals';

/** Returns true if `slug` is unused within the lookup scope (per-tenant for channels, global for users). */
export async function slugIsFree(ctx: DbContext, slug: string, lookup: SlugLookup) {
  return !(await slugTaken(ctx, { ...lookup, slug }));
}

/**
 * Splits create items into those with a free slug in the tenant and rejects taken slugs as `slug_exists`.
 * @public
 */
export async function keepItemsWithFreeSlug<T extends { id: string; slug: string }>(ctx: TenantDbContext, entityType: ChannelEntityType, items: T[]) {
  const lookup = { entityType, tenantId: ctx.var.tenantId };
  const taken = new Set<string>();
  await Promise.all(
    items.map(async ({ slug }) => {
      if (await slugTaken(ctx, { ...lookup, slug })) taken.add(slug);
    }),
  );
  const refusedIds = items.filter((item) => taken.has(item.slug)).map(({ id }) => id);
  // Omit empty reason keys because clients inspect them to select error messages.
  const refusalState: RefusalState = { refusedIds, refusalReasons: refusedIds.length ? { slug_exists: refusedIds } : {} };
  return { items: items.filter((item) => !taken.has(item.slug)), refusalState };
}

/**
 * Rejects a channel slug update if another row in the tenant uses `slug`; skips querying when unchanged.
 * @throws AppError 409 (`slug_exists`).
 * @public
 */
export async function requireSlugFree(
  ctx: DbContext,
  row: { entityType: ChannelEntityType; tenantId: string; slug: string },
  slug: string | undefined,
) {
  if (!slug || slug === row.slug) return;
  const { entityType, tenantId } = row;
  if (await slugTaken(ctx, { entityType, tenantId, slug })) throw new AppError(409, 'slug_exists', 'warn', { entityType, meta: { slug } });
}

/** Checks whether a channel slug is available in the request's tenant. */
export async function checkSlugOp(ctx: TenantDbContext, slug: string, entityType: ChannelEntityType): Promise<{ available: boolean }> {
  return { available: await slugIsFree(ctx, slug, { entityType, tenantId: ctx.var.tenantId }) };
}
