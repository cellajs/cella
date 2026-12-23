// review:unreviewed

import { uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';

/** Base columns of a channel or product entity; users are cross-tenant and do not spread them. */
export const tenantEntityColumns = <T extends string>(entityType: T) => ({
  id: uuid().primaryKey().$defaultFn(generateId),
  entityType: varchar({ enum: [entityType] })
    .notNull()
    .default(entityType),
  name: varchar({ length: maxLength.field }).notNull(),
  ...auditColumns(),
});
