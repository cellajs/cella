// review:unreviewed

import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { hierarchy, type ProductEntityType, type ResourceType } from 'shared';
import type { RetentionKey } from 'shared/retention-schedule';
import { channelTables } from '#/db/channel-tables.gen';
import { productTables } from '#/db/product-tables.gen';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';

interface TableWithId extends AnyPgTable {
  id: PgColumn;
}
export interface TableWithIdAndSlug extends TableWithId {
  slug: PgColumn;
}
/** A table the entity resolvers read by id, or by slug when it has one. */
export type ResolvableTable = TableWithId | TableWithIdAndSlug;

/** Entity-to-table mapping: the pinned channel and product table lists plus `user`, the one entity that is neither. */
export const entityTables = {
  user: usersTable,
  ...resolveTables(channelTables),
  ...resolveTables(productTables),
} as const satisfies Record<string, ResolvableTable>;

/** Calls each lazy table getter; the cast keeps each key's exact table type. */
function resolveTables<T extends Record<string, () => AnyPgTable>>(getters: T) {
  return Object.fromEntries(Object.entries(getters).map(([type, get]) => [type, get()])) as { [K in keyof T]: ReturnType<T[K]> };
}

// Drafts on a type that declares none count as published: the engine reads `publishedAt` only where drafts are declared.
for (const productType of hierarchy.productTypes) {
  const hasColumn = 'publishedAt' in entityTables[productType];
  if (hasColumn !== hierarchy.canDraft(productType)) {
    const fix = hasColumn ? 'declare `drafts: true` on the product in hierarchy-config.ts' : 'spread `publishedColumn` into its table';
    throw new Error(`[Permission] The ${productType} table and its hierarchy entry disagree on drafts: ${fix}.`);
  }
}
for (const channelType of hierarchy.channelTypes) {
  if (hierarchy.canDraft(channelType) && !('publishedAt' in entityTables[channelType])) {
    throw new Error(
      `[Permission] The ${channelType} channel declares drafts and its table has no publishedAt: spread \`channelPublishedColumn\` into it.`,
    );
  }
}

/** Resource-to-table mapping. */
export const resourceTables = {
  submission: submissionsTable,
  membership: membershipsTable,
  invitation: invitationsTable,
  tenant: tenantsTable,
  system_role: systemRolesTable,
  service_account: serviceAccountsTable,
  api_key: apiKeysTable,
  oauth_client: oauthClientsTable,
} as const satisfies Record<ResourceType, TableWithId>;

export type EntityModel<T extends keyof typeof entityTables> = (typeof entityTables)[T]['$inferSelect'];

type AllCapturedTables = typeof entityTables & typeof resourceTables;
export type CapturedType = keyof AllCapturedTables;
export type CapturedTable<T extends CapturedType> = AllCapturedTables[T];
export type CapturedModel<T extends CapturedType> = AllCapturedTables[T]['$inferSelect'];

/** The table of an entity type, typed to that type's own table. */
export function getEntityTable<T extends keyof typeof entityTables>(entityType: T): (typeof entityTables)[T] {
  return entityTables[entityType];
}

/** A table privilege the privilege map of `runtime_role` (`classifyRlsTables` in `scripts/db/runtime-privileges.ts`) gives. */
export type RuntimePrivilege = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

/** The rows a retention rule takes: those that match `where`, once `period` has passed after `since`. Both are SQL on the rule's table. */
export type AgedRows =
  | {
      /** The moment the period counts from, which the retention schedule shows as written here. */
      since: string;
      /** Absent when the rows go at `since` itself. */
      period?: RetentionKey;
      where?: string;
    }
  | { since?: undefined; period?: undefined; where: string };

/** Rows of one table the nightly retention run deletes; `what` they are, as the retention schedule lists them. */
export type SweepRule = { table: string; what: string } & AgedRows;

/** Product rows that age out: the nightly retention run soft-deletes them and queues their stored files for cleanup. */
export type ExpiryRule = { entityType: ProductEntityType; what: string } & AgedRows;
