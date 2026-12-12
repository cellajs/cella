// review status:unreviewed

import { sql } from 'drizzle-orm';
import { bigint, index, type PgColumn, varchar } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import { tombstoneColumns } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { stxColumns } from '#/db/utils/stx-columns';
import { tenantEntityColumns } from '#/db/utils/tenant-entity-columns';

/**
 * A position of its own for a row CDC has not stamped: a whole read pages by it as by a stamped one.
 * It stays above `Number.MIN_SAFE_INTEGER`, where such a read starts.
 */
const unstampedSeq = sql`-random(1, 9007199254740990)`;

/** The columns of every product table. */
export const productColumns = <T extends ProductEntityType>(entityType: T) => ({
  ...tenantEntityColumns(entityType),
  name: varchar({ length: maxLength.field }).notNull().default(`New ${entityType}`),
  ...stxColumns,
  description: varchar({ length: maxLength.html }).default(''),
  keywords: varchar({ length: maxLength.html }).notNull().default(''),
  ...tombstoneColumns(),
  /** Organization sequence for delta sync, stamped by CDC after commit; until then a random value below 0. */
  seq: bigint({ mode: 'number' }).notNull().default(unstampedSeq),
});

/** Indexes of every product table; `created_by` pairs with the organization for member counts and the replay check. */
export const productIndexes = (
  tableName: string,
  table: Record<'organizationId' | 'seq' | 'tenantId' | 'createdBy' | 'updatedBy' | 'deletedAt', PgColumn>,
) => [
  index(`${tableName}_organization_id_index`).on(table.organizationId),
  index(`${tableName}_organization_id_seq_index`).on(table.organizationId, table.seq),
  index(`${tableName}_tenant_id_index`).on(table.tenantId),
  index(`${tableName}_created_by_index`).on(table.createdBy, table.organizationId),
  index(`${tableName}_updated_by_index`).on(table.updatedBy),
  index(`${tableName}_deleted_at_index`).on(table.deletedAt).where(sql`${table.deletedAt} is not null`),
];
