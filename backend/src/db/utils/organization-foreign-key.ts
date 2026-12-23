// review:unreviewed

import { type AnyPgColumn, foreignKey } from 'drizzle-orm/pg-core';
import { organizationsTable } from '#/modules/organization/organization-db';

/** A row is deleted with its organization; an entity table has this key from its constraints helper. */
export const organizationForeignKey = (table: { organizationId: AnyPgColumn }) =>
  foreignKey({ columns: [table.organizationId], foreignColumns: [organizationsTable.id] }).onDelete('cascade');
