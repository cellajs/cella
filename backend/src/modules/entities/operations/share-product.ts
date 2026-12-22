// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { type ProductEntityType, visitorViews } from 'shared';
import { productShortLink } from 'shared/product-short-link';
import type { ActorContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { servedRow } from '#/db/utils/served-columns';
import { hasShareColumns, type ShareTable } from '#/db/utils/share-columns';
import { withActorRef } from '#/modules/actors/actor-refs';
import type { ProductResponse } from '#/modules/entities/operations/move-product';
import { writeServerUpdate } from '#/modules/entities/operations/update-products';
import type { shareBodySchema, unshareBodySchema } from '#/modules/entities/share-schema';
import { requireTenantShareLinks } from '#/modules/tenants/tenant-restrictions';
import { getValidProduct } from '#/permissions/get-valid-product';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { type EntityModel, getEntityTable } from '#/tables';
import { isExpiredDate } from '#/utils/is-expired-date';
import { log } from '#/utils/logger';

/**
 * The table of a product type with a visitor view.
 * @throws Error for a type without a visitor view or the share columns: its share route is an authoring mistake.
 */
export const shareTableOf = (entityType: ProductEntityType): ShareTable => {
  const table = getEntityTable(entityType);
  if (!visitorViews[entityType] || !hasShareColumns(table)) {
    throw new Error(`[share] ${entityType} declares no visitorView() or its table spreads no shareColumns: it takes no share.`);
  }
  return table;
};

/** The stored mutation of a share write: the client's ids, or the server's when it sent none. */
const shareStx = (stx: Pick<StxBase, 'mutationId' | 'sourceId'> | undefined): StxBase | undefined => stx && { ...stx, fieldTimestamps: {} };

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The stored share of a row the enclosing transaction holds locked. */
const storedShare = async (txCtx: ActorContext, table: ShareTable, id: string) => {
  const [stored] = await txCtx.var.db
    .select({ shared: table.shared, shareEndsAt: table.shareEndsAt })
    .from(table)
    .where(and(eq(table.id, id), requestOrganizationWhere(txCtx, table)));
  return { shared: stored?.shared === true, shareEndsAt: textOrNull(stored?.shareEndsAt) };
};

const servedShareRow = (ctx: ActorContext, table: ShareTable, row: EntityModel<ProductEntityType>) => withActorRef(ctx, servedRow(table, row));

/**
 * Shares a product row the caller may update: its short link then opens it to a visitor.
 * @returns The row's short link, and the row under the type's name as the write left it.
 * @throws AppError 404 when the caller cannot read the row.
 * @throws AppError 403 when the caller may not update the row, or its tenant shares nothing.
 */
export async function shareProductOp(
  ctx: ActorContext,
  entityType: ProductEntityType,
  id: string,
  input: z.infer<typeof shareBodySchema>,
): Promise<{ [entityType: string]: string | ProductResponse; link: string }> {
  const table = shareTableOf(entityType);
  const { link, row } = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true });
    requireTenantShareLinks(txCtx.var.tenant);

    const stored = await storedShare(txCtx, table, entity.id);
    // A share whose end has passed is over: sharing again starts a new one, with its own sharer and end.
    const lasting = stored.shared && (stored.shareEndsAt === null || !isExpiredDate(stored.shareEndsAt));
    const keptEnd = lasting ? stored.shareEndsAt : null;
    const shareEndsAt = input.shareEndsAt === undefined ? keptEnd : input.shareEndsAt && new Date(input.shareEndsAt).toISOString();

    const columns = lasting ? {} : { sharedBy: txCtx.var.actor.id };
    const { row } = await writeServerUpdate(txCtx, { entityType, table, entity }, { shared: true, shareEndsAt }, shareStx(input.stx), columns);
    return { link: productShortLink(entity.linkCode, entityType, 'number' in entity ? entity.number : 0), row };
  });

  log.info('Product shared', { entityType, id });
  return { link, [entityType]: await servedShareRow(ctx, table, row) };
}

/**
 * Ends a row's share for a caller who may update the row, in an archived channel too.
 * @returns The row as the write left it, or as stored when the row was not shared.
 * @throws AppError 404 when the caller cannot read the row; 403 when the caller may not update it.
 */
export async function unshareProductOp(
  ctx: ActorContext,
  entityType: ProductEntityType,
  id: string,
  input: z.infer<typeof unshareBodySchema>,
): Promise<ProductResponse> {
  const table = shareTableOf(entityType);
  const { row } = await tenantWrite(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true, ignoreArchive: true });
    return writeServerUpdate(txCtx, { entityType, table, entity }, { shared: false, shareEndsAt: null }, shareStx(input.stx), { sharedBy: null });
  });

  log.info('Product unshared', { entityType, id });
  return servedShareRow(ctx, table, row);
}
