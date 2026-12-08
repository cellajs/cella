import type { ChannelEntityType } from 'shared';
import type { DbContext, TenantDbContext } from '#/core/context';
import { type SlugLookup, slugTaken } from '#/modules/entities/entities-queries';

/** Whether no row of the lookup holds `slug`: a channel slug is unique inside its tenant, a user slug across them. */
export async function checkSlugAvailable(ctx: DbContext, slug: string, lookup: SlugLookup) {
  return !(await slugTaken(ctx, { ...lookup, slug }));
}

/**
 * Returns a Map of slug to availability; true means free.
 * @public
 */
export async function checkSlugsAvailable(ctx: DbContext, slugs: string[], lookup: SlugLookup) {
  const checks = slugs.map(async (slug) => [slug, await checkSlugAvailable(ctx, slug, lookup)] as const);
  return new Map(await Promise.all(checks));
}

/** Whether a channel slug is free in the request's tenant, for a client that checks before it creates or renames. */
export async function checkSlugOp(ctx: TenantDbContext, slug: string, entityType: ChannelEntityType): Promise<{ available: boolean }> {
  return { available: await checkSlugAvailable(ctx, slug, { entityType, tenantId: ctx.var.tenantId }) };
}
