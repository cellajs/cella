// review:unreviewed

import { and, eq, type InferSelectModel, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { listedProductsWhere, ownDraftsWhere, type ProductEntityTable } from '#/permissions/readable-rows';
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
 * Finds active rows already created by the caller matching `ids` in the current organization for idempotent create replay.
 * A row the caller no longer reads is left out: a replay returns no more than a read of the row does.
 * @returns Existing rows from an earlier attempt; empty for a fresh create.
 */
export async function findReplayedRows<T extends ReplayTable & ProductEntityTable>(
  ctx: ActorContext,
  table: T,
  ids: string[],
): Promise<InferSelectModel<T>[]> {
  const readable = or(listedProductsWhere(ctx, table), ownDraftsWhere(ctx, table));
  return tenantRead(ctx, (readCtx) =>
    readCtx.var.db
      .select()
      .from(table)
      .where(and(inArray(table.id, ids), eq(table.createdBy, ctx.var.actor.id), isNull(table.deletedAt), readable)),
  );
}

interface ReplaySplit<T extends ReplayTable & ProductEntityTable, I extends { id: string }> {
  replayed: InferSelectModel<T>[];
  /** Items not yet created; empty when all items are replays. */
  fresh: I[];
}

/** Partitions create items into existing replay rows and fresh items to insert. */
export async function splitReplayedItems<T extends ReplayTable & ProductEntityTable, I extends { id: string }>(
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
 * Builds a create response from replayed, newly inserted, and concurrently committed rows, marking remaining skipped ids as rejected.
 * @returns Combined rows, rejected ids, and whether this request inserted at least one row.
 */
export async function answerCreate<T extends ReplayTable & ProductEntityTable>(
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
 * Locks and partitions product delete ids by permission for idempotent deletes, excluding already-deleted rows visible to the caller from both lists.
 * @throws AppError 403 when no id is deletable or already deleted by a visible actor; Error if called outside a transaction.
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

  // Read after acquiring locks to catch rows deleted by a concurrent transaction.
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
