// review:unreviewed

import { type AnyPgColumn, foreignKey } from 'drizzle-orm/pg-core';

/** A key between two tables of one tenant carries the organization: a row never names a row of another organization, and goes with the row it names. */
export const tenantForeignKey = (
  table: { organizationId: AnyPgColumn },
  column: AnyPgColumn,
  target: { organizationId: AnyPgColumn; id: AnyPgColumn },
) => foreignKey({ columns: [table.organizationId, column], foreignColumns: [target.organizationId, target.id] }).onDelete('cascade');
