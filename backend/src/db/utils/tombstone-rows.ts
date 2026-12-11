// review status:unreviewed

import { and, type InferSelectModel, inArray, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { ActorContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { requestOrganizationWhere } from '#/db/utils/request-organization';
import { deleteStamps } from '#/db/utils/stamps';
import { stxWithIds } from '#/db/utils/stx-ids';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** A product table with `auditColumns`, `tombstoneColumns` and `stx`. */
export type TombstoneTable = PgTable &
  Record<'id' | 'tenantId' | 'organizationId' | 'createdBy' | 'updatedAt' | 'updatedBy' | 'deletedAt' | 'deletedBy' | 'stx', PgColumn>;

interface TombstoneRowsOpts {
  ids: string[];
  actorId: ActorId;
  /** The delete's own mutation and source ids. */
  stx: Pick<StxBase, 'mutationId' | 'sourceId'>;
  at?: string;
  where?: SQL;
}

/**
 * Soft-deletes the live rows among `ids` in the request's tenant and organization.
 * @returns The rows tombstoned; an id that is unknown, outside the tenant or organization, already deleted or refused by `where` is absent.
 */
export const tombstoneRows = async <T extends TombstoneTable>(
  ctx: ActorContext,
  table: T,
  { ids, actorId, stx, at, where }: TombstoneRowsOpts,
): Promise<InferSelectModel<T>[]> => {
  // Casts: Drizzle types a generic table's update loosely; `T` holds each written column and RETURNING gives full rows.
  const values = { ...deleteStamps(actorId, at), stx: stxWithIds(table.stx, stx) } as PgUpdateSetSource<T>;
  const rows = await ctx.var.db
    .update(table)
    .set(values)
    .where(and(inArray(table.id, ids), requestOrganizationWhere(ctx, table), isNull(table.deletedAt), where))
    .returning();
  return rows as InferSelectModel<T>[];
};
