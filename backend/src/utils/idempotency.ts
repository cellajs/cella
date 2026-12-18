// review:unreviewed

import { and, eq, type InferSelectModel, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { listedProductsWhere, ownDraftsWhere } from '#/permissions/readable-rows';
import { partitionByPermission } from '#/permissions/split-by-permission';
import { getEntityTable } from '#/tables';

interface ReplayTable extends PgTable {
  id: PgColumn;
  createdBy: PgColumn;
  deletedAt: PgColumn;
  tenantId: PgColumn;
  organizationId: PgColumn;
}

/**
 * The rows an earlier attempt of this create wrote, read by client id: the answer does not wait for CDC.
 * Only the caller's own existing rows in the request's tenant and organization count: an id another actor learned finds nothing.
 * So does the id of a row deleted since, whose insert then writes nothing.
 * @returns The rows found, empty for a new create; a create inserts only the items not among them.
 */
export async function findReplayedRows<T extends ReplayTable>(ctx: ActorContext, table: T, ids: string[]): Promise<InferSelectModel<T>[]> {
  return tenantRead(ctx, (readCtx) =>
    readCtx.var.db
      .select()
      .from(table)
      .where(and(inArray(table.id, ids), eq(table.createdBy, ctx.var.actor.id), isNull(table.deletedAt), requestOrganizationWhere(ctx, table))),
  );
}

/** A create's items, split by `splitReplayedItems`. */
interface ReplaySplit<T extends ReplayTable, I extends { id: string }> {
  replayed: InferSelectModel<T>[];
  /** Empty when every item is a replay: the create then inserts nothing. */
  fresh: I[];
}

/** Splits a create's items into the rows an earlier attempt of this create wrote and the items still to insert. */
export async function splitReplayedItems<T extends ReplayTable, I extends { id: string }>(
  ctx: ActorContext,
  table: T,
  items: I[],
): Promise<ReplaySplit<T, I>> {
  const replayed = await findReplayedRows(
    ctx,
    table,
    items.map((item) => item.id),
  );
  const replayedIds = new Set(replayed.map((row) => String(row.id)));
  return { replayed, fresh: items.filter((item) => !replayedIds.has(item.id)) };
}

/**
 * The rows a create answers after its insert, and the ids it refuses.
 * A fresh item the insert skipped that a concurrent attempt of this create committed is a replay; any other is refused.
 * @returns `created` is true when this request inserted a row.
 */
export async function answerCreate<T extends ReplayTable>(
  ctx: ActorContext,
  table: T,
  { replayed, fresh }: ReplaySplit<T, { id: string }>,
  inserted: InferSelectModel<T>[],
): Promise<{ rows: InferSelectModel<T>[]; refusedIds: string[]; created: boolean }> {
  const insertedIds = new Set(inserted.map((row) => String(row.id)));
  const missingIds = fresh.map((item) => item.id).filter((id) => !insertedIds.has(id));
  const committedMeanwhile = missingIds.length > 0 ? await findReplayedRows(ctx, table, missingIds) : [];
  const committedIds = new Set(committedMeanwhile.map((row) => String(row.id)));
  return {
    rows: [...replayed, ...inserted, ...committedMeanwhile],
    refusedIds: missingIds.filter((id) => !committedIds.has(id)),
    created: inserted.length > 0,
  };
}

/**
 * Splits a product delete's ids by permission: a delete sent twice answers the same both times.
 * A row that is already deleted is in neither list, whoever deleted it.
 * Only rows the caller deleted or can read count, and any other deleted row is refused like one that does not exist.
 * That includes a row bound to a host that someone else deleted: a filter of readable rows holds no bound row.
 * It locks the rows it decides on until the delete's transaction ends, and reads the deleted ones after those locks.
 * Both reads run with `includeDeleted`, the setting of that transaction.
 * @throws AppError 403 when the caller may delete none of the ids and none is already deleted.
 * @throws outside a transaction: its locks would end before the tombstone.
 */
export async function splitDeleteByPermission(
  ctx: ActorContext,
  table: ReplayTable & { deletedBy: PgColumn },
  entityType: ProductEntityType,
  ids: string[],
): Promise<{ allowedIds: string[]; refusedIds: string[] }> {
  if ('$client' in ctx.var.db) throw new Error('splitDeleteByPermission: the row locks need the transaction of the delete');
  const productTable = getEntityTable(entityType);
  const split = await partitionByPermission(ctx, 'delete', entityType, ids, { forUpdate: true, includeDeleted: true });

  // Read after the locks: a delete that committed while this one waited leaves its row deleted, as a delete sent again finds it.
  const alreadyDeleted = split.refusedIds.length
    ? await tenantRead(
        ctx,
        (readCtx) =>
          readCtx.var.db
            .select({ id: table.id })
            .from(table)
            .where(
              and(
                inArray(table.id, split.refusedIds),
                isNotNull(table.deletedAt),
                requestOrganizationWhere(ctx, table),
                or(eq(table.deletedBy, ctx.var.actor.id), listedProductsWhere(ctx, productTable), ownDraftsWhere(ctx, productTable)),
              ),
            ),
        { includeDeleted: true },
      )
    : [];
  const deleted = new Set(alreadyDeleted.map(({ id }) => String(id)));
  if (!split.allowedIds.length && !deleted.size) throw new AppError(403, 'forbidden', 'warn', { entityType });
  return { allowedIds: split.allowedIds, refusedIds: split.refusedIds.filter((id) => !deleted.has(id.toLowerCase())) };
}
