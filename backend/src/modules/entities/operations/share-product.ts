import { randomInt } from 'node:crypto';
import type { z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { type ProductEntityType, scopeAllows, visitorViews } from 'shared';
import { productShareLink } from 'shared/product-share-link';
import { shareCodeLength } from 'shared/share-link';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { assertNoWriteBetween, assertPreconditionsChecked, preconditionWhere } from '#/core/preconditions';
import { resolveServerUpdateOps } from '#/core/stx/resolve-update';
import { tenantContext } from '#/db/tenant-context';
import { requestScopeWhere } from '#/db/utils/request-scope';
import { servedRow } from '#/db/utils/served-columns';
import { hasShareColumns, type ShareTable } from '#/db/utils/share-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withActorRef } from '#/modules/actors/actor-refs';
import type { shareBodySchema, unshareBodySchema } from '#/modules/entities/share-schema';
import { assertTenantPublicSharing } from '#/modules/tenants/tenant-restrictions';
import { accessFrom } from '#/permissions/access';
import { administeredOrganizationIds } from '#/permissions/administered-organizations';
import { getValidProduct } from '#/permissions/get-valid-product';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { type EntityModel, getEntityTable, type TrackedModel } from '#/tables';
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
    .where(and(eq(table.id, id), requestScopeWhere(txCtx, table)));
  return { shareCode: textOrNull(stored?.shareCode), sharedBy: textOrNull(stored?.sharedBy), shareEndsAt: textOrNull(stored?.shareEndsAt) };
};

type ShareWrite = { entityType: ProductEntityType; table: ShareTable; entity: EntityModel<ProductEntityType> };

/**
 * Writes a share's served fields through the product's update path, with its code and sharer: one server HLC, the
 * write's stamps, `<type>.updated` with the fields it changed. Nothing when the served fields stay as stored.
 * @returns The row as written, or as stored when nothing changed.
 * @throws AppError 412 when a write landed after the precondition check.
 */
const writeShare = async (
  txCtx: ActorContext,
  { entityType, table, entity }: ShareWrite,
  ops: { shared: boolean; shareEndsAt: string | null },
  columns: { shareCode?: string | null; sharedBy?: string | null },
  stx: StxBase | undefined,
) => {
  const resolved = resolveServerUpdateOps(entityType, entity, ops, stx);
  if (!resolved.changed) {
    assertPreconditionsChecked(txCtx, entityType);
    return entity;
  }

  // Drizzle types an update of a generic table loosely: the constraint names every key set.
  const values = { ...resolved.values, ...columns, stx: resolved.stx, ...updateStamps(txCtx.var.actor.id) } as PgUpdateSetSource<ShareTable>;
  const [updated] = await txCtx.var.db
    .update(table)
    .set(values)
    .where(and(eq(table.id, entity.id), requestScopeWhere(txCtx, table), preconditionWhere(txCtx, table)))
    .returning();
  if (!updated) {
    assertNoWriteBetween(txCtx, entityType, entity.id);
    throw new AppError(404, 'not_found', 'warn', { entityType });
  }
  // `table` is the table of `entityType`, a link the generic signature cannot state.
  const after = updated as TrackedModel<ProductEntityType>;
  await dispatchMutation(txCtx, `${entityType}.updated`, { before: [entity], after: [after], changedFields: [resolved.acceptedFieldNames] });
  return after;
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
    assertTenantPublicSharing(txCtx.var.tenant);

    const stored = await storedShare(txCtx, table, entity.id);
    const lastingCode = stored.shareEndsAt === null || Date.parse(stored.shareEndsAt) > Date.now() ? stored.shareCode : null;
    const shareCode = lastingCode ?? generateShareCode();
    const keptEnd = lastingCode ? stored.shareEndsAt : null;
    const shareEndsAt = input.shareEndsAt === undefined ? keptEnd : input.shareEndsAt && new Date(input.shareEndsAt).toISOString();

    const columns = lastingCode ? {} : { shareCode, sharedBy: txCtx.var.actor.id };
    const row = await writeShare(txCtx, { entityType, table, entity }, { shared: true, shareEndsAt }, columns, shareStx(input.stx));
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
  const row = await tenantContext(ctx, async (txCtx) => {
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
    return writeShare(txCtx, { entityType, table, entity }, { shared: false, shareEndsAt: null }, columns, shareStx(input.stx));
  });

  log.info('Product unshared', { entityType, id });
  return servedShareRow(ctx, table, row);
}
