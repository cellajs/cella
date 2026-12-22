// review:unreviewed

import { type AnyPgColumn, foreignKey } from 'drizzle-orm/pg-core';

/** A key between two tenant tables carries the tenant: a row never names a row of another tenant, and goes with the row it names. */
export const tenantForeignKey = (table: { tenantId: AnyPgColumn }, column: AnyPgColumn, target: { tenantId: AnyPgColumn; id: AnyPgColumn }) =>
  foreignKey({ columns: [table.tenantId, column], foreignColumns: [target.tenantId, target.id] }).onDelete('cascade');
