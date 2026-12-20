// review:unreviewed

import { sql } from 'drizzle-orm';
import { bigint, index, type PgColumn, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import { linkCodeLength } from 'shared/short-link';
import { tombstoneColumns } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { stxColumns } from '#/db/utils/stx-columns';
import { tenantEntityColumns } from '#/db/utils/tenant-entity-columns';

/**
 * A position of its own for a row CDC has not sequenced: a whole read pages by it as by a sequenced one.
 * It stays above `Number.MIN_SAFE_INTEGER`, where such a read starts.
 */
const unsequencedSeq = sql`-random(1, 9007199254740990)`;

/** 32 bits from `gen_random_uuid()`, the database's strong generator: `random()` can be predicted from the values it gave before. */
const strongInt = "(('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint)";

/**
 * A link code drawn as the row is inserted: a digit, then thirteen of `[a-z0-9]`. It opens a shared row to a visitor.
 * Inline, as `unsequencedSeq` is: a default cannot call a function that a later migration creates.
 * Volatile: a migration that adds the column gives each existing row a code of its own.
 */
const drawnLinkCode = sql.raw(
  `(${[
    `(${strongInt} % 10)::text`,
    ...Array.from({ length: linkCodeLength - 1 }, () => `substr('0123456789abcdefghijklmnopqrstuvwxyz', (${strongInt} % 36)::int + 1, 1)`),
  ].join(' || ')})`,
);

/** The columns of every product table. */
export const productColumns = <T extends ProductEntityType>(entityType: T) => ({
  ...tenantEntityColumns(entityType),
  name: varchar({ length: maxLength.field }).notNull().default(`New ${entityType}`),
  ...stxColumns,
  description: varchar({ length: maxLength.html }).default(''),
  keywords: varchar({ length: maxLength.html }).notNull().default(''),
  ...tombstoneColumns(),
  /** Organization sequence the range fetch pages by, written by CDC after commit; until then a random value below 0. */
  seq: bigint({ mode: 'number' }).notNull().default(unsequencedSeq),
  /** The row's address in a short link, for a reader of the row and for a visitor while the row is shared. No write names it: the database draws it. */
  linkCode: varchar({ length: linkCodeLength }).notNull().default(drawnLinkCode),
});

/** Indexes of every product table; `created_by` pairs with the organization for member counts and the replay check. */
export const productIndexes = (
  tableName: string,
  table: Record<'organizationId' | 'seq' | 'tenantId' | 'createdBy' | 'updatedBy' | 'deletedAt' | 'linkCode', PgColumn>,
) => [
  index(`${tableName}_organization_id_seq_index`).on(table.organizationId, table.seq),
  index(`${tableName}_tenant_id_index`).on(table.tenantId),
  index(`${tableName}_created_by_index`).on(table.createdBy, table.organizationId),
  index(`${tableName}_updated_by_index`).on(table.updatedBy),
  index(`${tableName}_deleted_at_index`).on(table.deletedAt).where(sql`${table.deletedAt} is not null`),
  uniqueIndex(`${tableName}_link_code_unique`).on(table.linkCode),
];
