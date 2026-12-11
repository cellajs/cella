// review status:unreviewed

import { type AnyPgColumn, foreignKey } from 'drizzle-orm/pg-core';
import { organizationsTable } from '#/modules/organization/organization-db';

/** A row's tenant can never disagree with its organization's tenant, and the row is deleted with the organization. */
export const organizationForeignKey = (table: { tenantId: AnyPgColumn; organizationId: AnyPgColumn }) =>
  foreignKey({
    columns: [table.tenantId, table.organizationId],
    foreignColumns: [organizationsTable.tenantId, organizationsTable.id],
  }).onDelete('cascade');
