// review:unreviewed

import type { ChannelEntityType } from 'shared';
import type { DbContext, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type SlugLookup, slugTaken } from '#/modules/entities/entities-queries';
import type { RefusalState } from '#/utils/batch-refusals';

/** Whether `slug` is free: a channel slug is unique inside its tenant, a user slug across tenants. */
export async function slugIsFree(ctx: DbContext, slug: string, lookup: SlugLookup) {
  return !(await slugTaken(ctx, { ...lookup, slug }));
}

/**
 * Keeps a create's items whose slug is free in the request's tenant and refuses the rest as `slug_exists`.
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
  // A reason never appears without ids: clients read the reason keys to pick their error.
  const refusalState: RefusalState = { refusedIds, refusalReasons: refusedIds.length ? { slug_exists: refusedIds } : {} };
  return { items: items.filter((item) => !taken.has(item.slug)), refusalState };
}

/**
 * Refuses an update that gives a channel a slug another row of its tenant holds; no query for an unchanged slug.
 * @throws AppError 409 `slug_exists`.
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

/** Whether a channel slug is free in the request's tenant. */
export async function checkSlugOp(ctx: TenantDbContext, slug: string, entityType: ChannelEntityType): Promise<{ free: boolean }> {
  return { free: await slugIsFree(ctx, slug, { entityType, tenantId: ctx.var.tenantId }) };
}
