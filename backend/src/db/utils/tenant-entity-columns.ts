// review:unreviewed

import { uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';

/**
 * Base columns of a channel or product entity; users are cross-tenant and do not spread them.
 * `tenantId` keys to its tenant through the organization: only `organizations` keys to `tenants` itself.
 */
export const tenantEntityColumns = <T extends string>(entityType: T) => ({
  id: uuid().primaryKey().$defaultFn(generateId),
  entityType: varchar({ enum: [entityType] })
    .notNull()
    .default(entityType),
  tenantId: varchar({ length: tenantIdLength }).notNull(),
  name: varchar({ length: maxLength.field }).notNull(),
  ...auditColumns(),
});
