// review:unreviewed

import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { tenantForeignKey } from '#/db/utils/tenant-foreign-key';
import { organizationsTable } from '#/modules/organization/organization-db';

/** A row's tenant never disagrees with its organization's, and the row is deleted with it; an entity table has it from its constraints helper. */
export const organizationForeignKey = (table: { tenantId: AnyPgColumn; organizationId: AnyPgColumn }) =>
  tenantForeignKey(table, table.organizationId, organizationsTable);
