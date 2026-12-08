import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { type appConfig, hierarchy, type ProductEntityType, type ResourceType } from 'shared';
import type { RetentionAnchor, RetentionKey } from 'shared/retention-schedule';
import { channelTables } from '#/db/channel-tables.app';
import { productTables } from '#/db/product-tables.app';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { requestsTable } from '#/modules/requests/requests-db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';

type TableWithId = AnyPgTable & { id: PgColumn };
export type TableWithIdAndSlug = TableWithId & { slug: PgColumn };
/** A table the entity resolvers read by id, or by slug when it has one. */
export type ResolvableTable = TableWithId | TableWithIdAndSlug;

/** Resolves a pinned map of lazy table getters, keeping each key's exact table type. */
function resolveTables<T extends Record<string, () => AnyPgTable>>(getters: T) {
  return Object.fromEntries(Object.entries(getters).map(([type, get]) => [type, get()])) as { [K in keyof T]: ReturnType<T[K]> };
}

/**
 * Entity-to-table mapping, derived from the pinned `channel-tables.app.ts` and `product-tables.app.ts`
 * lists plus `user`, the one entity that is neither. `satisfies` enforces shape without widening keys.
 */
export const entityTables = {
  user: usersTable,
  ...resolveTables(channelTables),
  ...resolveTables(productTables),
} as const satisfies Record<string, ResolvableTable>;

// The engine reads `publishedAt` of every row whose type declares drafts, and a draft column of a type that declares none
// would read as published: a product type declares drafts exactly when its table carries the column.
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
  request: requestsTable,
  membership: membershipsTable,
  invitation: invitationsTable,
  tenant: tenantsTable,
  system_role: systemRolesTable,
  service_account: serviceAccountsTable,
  api_key: apiKeysTable,
  oauth_client: oauthClientsTable,
} as const satisfies Record<ResourceType, TableWithId>;

export type EntityModel<T extends keyof typeof entityTables> = (typeof entityTables)[T]['$inferSelect'];

type AllTrackedTables = typeof entityTables & typeof resourceTables;
export type TrackedType = keyof AllTrackedTables;
export type TrackedTable<T extends TrackedType> = AllTrackedTables[T];
export type TrackedModel<T extends TrackedType> = AllTrackedTables[T]['$inferSelect'];

/** The table of an entity type, typed to that type's own table. */
export function getEntityTable<T extends keyof typeof entityTables>(entityType: T): (typeof entityTables)[T] {
  return entityTables[entityType];
}

/** One table converted to native range partitions by the retention side-effect migration; `apply_retention()` drops what is past its period. */
export interface PartitionConfig {
  name: string;
  /** What the rows are, as the retention schedule names them. */
  what: string;
  /** Column to partition by; must be NOT NULL and part of the primary key. */
  partitionColumn: string;
  /** Partition interval in days, weeks or months (e.g., '1 week'): a partition drops whole, so a row outlives its period by up to one. */
  interval: string;
  /** The `appConfig.retention` key after which a partition drops; null keeps every partition. */
  period: RetentionKey | null;
  /** What `partitionColumn` holds. */
  anchor: RetentionAnchor;
}

/**
 * App partition entry (`appPartitionConfigs` in product-tables.app.ts): the Drizzle table stands in for `name`. The
 * parity test then checks the same schema the migration converts.
 */
export type AppPartitionConfig = Omit<PartitionConfig, 'name'> & { table: AnyPgTable };

/** A table privilege the runtime role's grant map (`classifyRlsTables` in the RLS migration) gives. */
export type RuntimePrivilege = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

/** A per-user cap of `appConfig`, such as `maxDevicesPerUser`. */
export type RetentionCap = Extract<keyof typeof appConfig, `max${string}PerUser`>;

/**
 * A plain table the retention procedure sweeps row by row. `aged` renders the SQL condition under which a row goes from
 * the rule's period, as an interval literal (`after`), and from its cap: the retention schedule states what the SQL applies.
 */
export interface SweepRule {
  table: string;
  /** What the rows are, as the retention schedule names them. */
  what: string;
  /** The `appConfig.retention` key; null for a rule bound to its anchor alone, whose `after` is 0 days. */
  period: RetentionKey | null;
  anchor: RetentionAnchor;
  /** For anchor `cap`: the least recent rows beyond it go. */
  cap?: RetentionCap;
  aged: (limits: { after: string; cap: number }) => string;
}

/**
 * Live rows of a product table that age out as tombstones: the retention procedure soft-deletes them as the server, a
 * delete the stream carries, and queues their stored files for the cleanup. The tombstone goes after the deleted-items
 * period, as every product's does. `aged` renders the condition from the rule's period (`after`).
 */
export interface ExpiryRule {
  entityType: ProductEntityType;
  what: string;
  period: RetentionKey;
  anchor: RetentionAnchor;
  aged: (limits: { after: string }) => string;
}

/** SQL the retention procedure runs before anything ages out; `what` names the work in the retention schedule. */
export interface RetentionStep {
  what: string;
  sql: string;
}
