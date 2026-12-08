import { randomInt } from 'node:crypto';
import type { z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { type ProductEntityType, scopeAllows, visitorViews } from 'shared';
import { productShareLink } from 'shared/product-share-link';
import { shareCodeLength } from 'shared/share-link';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantContext } from '#/db/tenant-context';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { servedRow } from '#/db/utils/served-columns';
import { hasShareColumns, type ShareTable } from '#/db/utils/share-columns';
import { withActorRef } from '#/modules/actors/actor-refs';
import { writeServerUpdate } from '#/modules/entities/operations/move-product';
import type { shareBodySchema, unshareBodySchema } from '#/modules/entities/share-schema';
import { requireTenantPublicSharing } from '#/modules/tenants/tenant-restrictions';
import { accessFrom } from '#/permissions/access';
import { administeredOrganizationIds } from '#/permissions/administered-organizations';
import { getValidProduct } from '#/permissions/get-valid-product';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { type EntityModel, getEntityTable } from '#/tables';
import { log } from '#/utils/logger';

const codeCharacters = '0123456789abcdefghijklmnopqrstuvwxyz';

/** A share code: a digit, then eleven of `[a-z0-9]`, each drawn uniformly from the cryptographic source. */
const generateShareCode = (): string => {
  let code = String(randomInt(10));
  while (code.length < shareCodeLength) code += codeCharacters[randomInt(codeCharacters.length)];
  return code;
};

/**
 * The table of a product type with a visitor view.
 * @throws Error for a type without one, or whose table lacks the share columns: its share route is an authoring mistake.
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

/** The stored share of a row the caller holds locked, its code and sharer included, which no served read carries. */
const storedShare = async (txCtx: ActorContext, table: ShareTable, id: string) => {
  const [stored] = await txCtx.var.db
    .select({ shareCode: table.shareCode, sharedBy: table.sharedBy, shareEndsAt: table.shareEndsAt })
    .from(table)
    .where(and(eq(table.id, id), requestOrganizationWhere(txCtx, table)));
  return { shareCode: textOrNull(stored?.shareCode), sharedBy: textOrNull(stored?.sharedBy), shareEndsAt: textOrNull(stored?.shareEndsAt) };
};

/** A row a share wrote, as an update answers it: less its unserved columns, its writers as references. */
const servedShareRow = (ctx: ActorContext, table: ShareTable, row: EntityModel<ProductEntityType>) => withActorRef(ctx, servedRow(table, row));

/**
 * Shares a product row the caller may update, in a tenant whose kind shares: its link opens the row to a visitor who
 * holds it. A second call while the share lasts answers the same link, and `shareEndsAt` moves its end when given. A
 * share whose end has passed is over: the call makes a new link, without an end unless `shareEndsAt` gives one.
 * @returns The link, and the row under the type's name as the write left it.
 * @throws AppError 404 when the caller cannot read the row; 403 when it may not update it, or its tenant shares nothing.
 */
export async function shareProductOp(ctx: ActorContext, entityType: ProductEntityType, id: string, input: z.infer<typeof shareBodySchema>) {
  const table = shareTableOf(entityType);
  const { link, row } = await tenantContext(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'update', { forUpdate: true });
    requireTenantPublicSharing(txCtx.var.tenant);

    const stored = await storedShare(txCtx, table, entity.id);
    const lastingCode = stored.shareEndsAt === null || Date.parse(stored.shareEndsAt) > Date.now() ? stored.shareCode : null;
    const shareCode = lastingCode ?? generateShareCode();
    const keptEnd = lastingCode ? stored.shareEndsAt : null;
    const shareEndsAt = input.shareEndsAt === undefined ? keptEnd : input.shareEndsAt && new Date(input.shareEndsAt).toISOString();

    const columns = lastingCode ? {} : { shareCode, sharedBy: txCtx.var.actor.id };
    const { row } = await writeServerUpdate(txCtx, { entityType, table, entity }, { shared: true, shareEndsAt }, shareStx(input.stx), columns);
    return { link: productShareLink(shareCode, entityType, 'number' in entity ? entity.number : 0), row };
  });

  log.info('Product shared', { entityType, id });
  return { link, [entityType]: await servedShareRow(ctx, table, row) };
}

/** Whether the caller may update the row, as `getValidProduct` decides it whether or not its home is archived. */
const mayUpdate = (txCtx: ActorContext, entityType: ProductEntityType, id: string) =>
  getValidProduct(txCtx, id, entityType, 'update', { ignoreArchive: true }).then(
    () => true,
    (error: unknown) => {
      if (error instanceof AppError && error.status === 403) return false;
      throw error;
    },
  );

/**
 * Ends the share of a product row: the link opens it no more. An updater of the row, its sharer and an admin of its
 * organization may end it, in an archived channel too; a row not shared is left as stored.
 * @returns The row as the write left it.
 * @throws AppError 404 when the caller cannot read the row; 403 when it is none of the three.
 */
export async function unshareProductOp(ctx: ActorContext, entityType: ProductEntityType, id: string, input: z.infer<typeof unshareBodySchema>) {
  const table = shareTableOf(entityType);
  const { row } = await tenantContext(ctx, async (txCtx) => {
    const { entity } = await getValidProduct(txCtx, id, entityType, 'read', { forUpdate: true });

    const actorId = txCtx.var.actor.id;
    const stored = await storedShare(txCtx, table, entity.id);
    const mayEnd =
      scopeAllows(accessFrom(txCtx), entityType, 'update') &&
      (stored.sharedBy === actorId ||
        administeredOrganizationIds(txCtx, [entity.organizationId]).length > 0 ||
        (await mayUpdate(txCtx, entityType, entity.id)));
    if (!mayEnd) throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { action: 'update' } });

    const columns = { shareCode: null, sharedBy: null };
    return writeServerUpdate(txCtx, { entityType, table, entity }, { shared: false, shareEndsAt: null }, shareStx(input.stx), columns);
  });

  log.info('Product unshared', { entityType, id });
  return servedShareRow(ctx, table, row);
}
