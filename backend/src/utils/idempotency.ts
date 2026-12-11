// review status:unreviewed

import { and, eq, type InferSelectModel, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { partitionByPermission } from '#/permissions/split-by-permission';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

type ProductTable = PgTable & { id: PgColumn; createdBy: PgColumn; deletedAt: PgColumn; tenantId: PgColumn; organizationId: PgColumn };

/**
 * The rows an earlier attempt of this create wrote, read by client id: the answer does not wait for CDC.
 * Only the caller's own live rows in the request's tenant and organization count: an id another actor learned finds nothing.
 * So does the id of a row deleted since, whose insert then writes nothing.
 * @returns The rows found, empty for a new create; a create inserts only the items not among them.
 */
export async function findReplayedRows<T extends ProductTable>(ctx: ActorContext, table: T, ids: string[]): Promise<InferSelectModel<T>[]> {
  return tenantRead(ctx, (readCtx) =>
    readCtx.var.db
      .select()
      .from(table)
      .where(and(inArray(table.id, ids), eq(table.createdBy, ctx.var.actor.id), isNull(table.deletedAt), requestOrganizationWhere(ctx, table))),
  );
}

/**
 * Splits a product delete's ids by permission: a delete sent twice answers the same both times.
 * A row an earlier attempt of this delete removed is in neither list.
 * Only the caller's deletes whose `stx` holds this `mutationId` count: a row another mutation deleted stays refused.
 * @param stx - The delete's `stx`, whose `mutationId` the soft delete stores on each row it removes.
 * @param options.forUpdate - Inside the delete's transaction, locks the rows it decides on until that transaction ends.
 * @throws AppError 403 when the caller may delete none of the ids and no earlier attempt deleted any.
 */
export async function splitDeleteByPermission<T extends ProductTable & { deletedBy: PgColumn; stx: PgColumn }>(
  ctx: ActorContext,
  table: T,
  entityType: ProductEntityType,
  ids: string[],
  stx: Pick<StxBase, 'mutationId'>,
  { forUpdate = false }: { forUpdate?: boolean } = {},
): Promise<{ allowedIds: string[]; refusedIds: string[] }> {
  const deletedByAttempt = await tenantRead(
    ctx,
    (readCtx) =>
      readCtx.var.db
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            inArray(table.id, ids),
            isNotNull(table.deletedAt),
            eq(table.deletedBy, ctx.var.actor.id),
            sql`${table.stx}->>'mutationId' = ${stx.mutationId}`,
            requestOrganizationWhere(ctx, table),
          ),
        ),
    { includeDeleted: true },
  );
  const deleted = new Set(deletedByAttempt.map(({ id }) => String(id)));
  const remaining = ids.filter((id) => !deleted.has(id.toLowerCase()));

  const split = remaining.length
    ? await partitionByPermission(ctx, 'delete', entityType, remaining, { forUpdate })
    : { allowedIds: [], refusedIds: [] };
  if (!split.allowedIds.length && !deleted.size) throw new AppError(403, 'forbidden', 'warn', { entityType });
  return split;
}
