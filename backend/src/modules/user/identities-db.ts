// review status:unreviewed

import { sql } from 'drizzle-orm';
import { index, jsonb, snakeCase, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { maxLength, tenantIdLength } from '#/db/utils/constraints';
import type { UserId } from '#/db/utils/ids';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';
import { connectionsTable } from '#/modules/connections/connections-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';

/** Trust class of an external identity: social OAuth, an institution's SSO federation, or an LTI platform's launch. */
const identityKinds = ['oauth', 'sso', 'lti'] as const;
export type IdentityKind = (typeof identityKinds)[number];

/** A user's external identities; `email` is a display snapshot, never a key or a lookup. */
export const identitiesTable = snakeCase.table(
  'identities',
  {
    createdAt: timestampColumns.createdAt,
    id: uuid().primaryKey().$defaultFn(generateId),
    userId: uuid()
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    kind: varchar({ enum: identityKinds }).notNull().default('oauth'),
    /** The OAuth provider slug for `oauth`, a federation key for `sso`, the platform's issuer for `lti`. */
    provider: varchar({ length: maxLength.field }).notNull(),
    subject: varchar({ length: maxLength.field }).notNull(),
    /** Tenant of an `lti` identity, null otherwise; a platform reaches only the accounts made through its tenant. */
    tenantId: varchar({ length: tenantIdLength }).references(() => tenantsTable.id, { onDelete: 'cascade' }),
    email: varchar({ length: maxLength.field }),
    /** Null until proven by an inbox click or by a provider whose assertion counts as proof. */
    provenAt: isoTimestamp(),
    /** The connection an `sso` identity came through or an `lti` one last launched through; null for `oauth`. */
    connectionId: uuid().references(() => connectionsTable.id, { onDelete: 'set null' }),
    /** Claims snapshot for sso identities (affiliations, acr); nothing reads it for authorization. */
    data: jsonb().$type<Record<string, unknown>>(),
    lastSignInAt: isoTimestamp(),
  },
  (table) => [
    index('identities_user_id_idx').on(table.userId),
    uniqueIndex('identities_kind_provider_subject_idx').on(table.kind, table.provider, table.subject).where(sql`${table.kind} <> 'lti'`),
    uniqueIndex('identities_lti_tenant_subject_idx').on(table.tenantId, table.provider, table.subject).where(sql`${table.kind} = 'lti'`),
  ],
);

export type IdentityModel = typeof identitiesTable.$inferSelect;
export type InsertIdentityModel = typeof identitiesTable.$inferInsert;
