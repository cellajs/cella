// review:unreviewed

import type { Table } from 'drizzle-orm';
import type { ProductEntityType } from 'shared';
import type { DbContext } from '#/core/context';
import { servedRow, type UnservedColumnsOf } from '#/db/utils/served-columns';
import { type WithActorRefs, withActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import type { UpdatableTable } from '#/modules/entities/operations/update-products';
import type { EntityModel } from '#/tables';

/** The response of an operation that writes a row of any product type. */
export type ProductResponse = WithActorRefs<Omit<EntityModel<ProductEntityType>, UnservedColumnsOf<UpdatableTable>>>;

interface WriterColumns {
  createdBy: string | null;
  updatedBy: string | null;
  deletedBy: string | null;
}

/** A product row the server read or wrote whole, as a response returns it: without server-only and secret columns, its writers as references. */
export async function toProductResponse<T extends Table, R extends WriterColumns>(
  ctx: DbContext,
  table: T,
  row: R,
): Promise<WithActorRefs<Omit<R, UnservedColumnsOf<T>>>> {
  return withActorRef(ctx, servedRow(table, row));
}

/** `toProductResponse` for a batch, which reads all writers in one query. */
export async function toProductResponses<T extends Table, R extends WriterColumns>(
  ctx: DbContext,
  table: T,
  rows: R[],
): Promise<WithActorRefs<Omit<R, UnservedColumnsOf<T>>>[]> {
  return withActorRefs(
    ctx,
    rows.map((row) => servedRow(table, row)),
  );
}
