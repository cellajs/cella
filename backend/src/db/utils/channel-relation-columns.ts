// review:unreviewed

import { sql } from 'drizzle-orm';
import { type AnyPgTable, check, index, type PgColumn, unique, uuid } from 'drizzle-orm/pg-core';
import {
  type AncestorChannelType,
  appConfig,
  type ChannelEntityType,
  type ChannelTypeBelowOrganization,
  type EntityIdColumns,
  type EntityType,
  entityIdColumnName,
  hierarchy,
  type NullableAncestorType,
  type ProductEntityType,
} from 'shared';
import { channelTables } from '#/db/channel-tables.app';
import { tenantForeignKey } from '#/db/utils/tenant-foreign-key';

type NotNullUuid = ReturnType<ReturnType<typeof uuid>['notNull']>;
type NullableUuid = ReturnType<typeof uuid>;
/** A channel table, with the columns an ancestor id column references. */
export interface ChannelTable extends AnyPgTable {
  id: PgColumn;
  tenantId: PgColumn;
}

/** The columns of a table that names channels: its `tenantId` and an id column per channel type it names. */
type ChannelNamingColumns = Record<string, PgColumn> & { tenantId: PgColumn };

/** Called only while drizzle builds constraints, which makes the channel-product import cycle harmless. */
const channelTable = (channelType: ChannelEntityType): ChannelTable => channelTables[channelType]();

/** A composite tenant key per channel id column, the organization's included; null channel ids are unchecked. */
const channelForeignKeys = (table: ChannelNamingColumns, channelTypes: readonly ChannelEntityType[]) =>
  channelTypes.map((type) => tenantForeignKey(table, table[appConfig.entityIdColumnKeys[type]], channelTable(type)));

const ancestorIndex = (tableName: string, table: ChannelNamingColumns, type: ChannelEntityType) =>
  index(`${tableName}_${entityIdColumnName(type)}_index`).on(table[appConfig.entityIdColumnKeys[type]]);

/** Strict ancestors are non-null columns, except declared `nullableAncestors`. */
type ChannelRelationColumns<E extends string> = EntityIdColumns<Exclude<AncestorChannelType<E>, NullableAncestorType<E>> & EntityType, NotNullUuid> &
  EntityIdColumns<Extract<AncestorChannelType<E>, NullableAncestorType<E>> & EntityType, NullableUuid>;

type ActivityChannelColumns = EntityIdColumns<AncestorChannelType<ProductEntityType> & EntityType, NullableUuid>;

/** One id column per ancestor channel; their foreign keys come from `channelRelationConstraints`. */
export const channelRelationColumns = <E extends ProductEntityType>(entityType: E): ChannelRelationColumns<E> => {
  const nullableAncestors = new Set<string>(hierarchy.getNullableAncestors(entityType));
  const columns: Record<string, NotNullUuid | NullableUuid> = {};

  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    columns[appConfig.entityIdColumnKeys[ancestor]] = nullableAncestors.has(ancestor) ? uuid() : uuid().notNull();
  }

  return columns as ChannelRelationColumns<E>;
};

/** A product table's composite tenant key per ancestor, and an index per ancestor below the organization (`productIndexes` has its own). */
export const channelRelationConstraints = (tableName: string, table: ChannelNamingColumns, entityType: ProductEntityType) => {
  const ancestors = hierarchy.getOrderedAncestors(entityType);
  const indexes = ancestors.filter((type) => type !== 'organization').map((type) => ancestorIndex(tableName, table, type));
  return [...indexes, ...channelForeignKeys(table, ancestors)];
};

/**
 * The keys and indexes of a channel table: `(tenant_id, id)` for the composite tenant keys below it, its slug unique per
 * tenant (a slug check tells nothing of another tenant), its writer indexes, and an index and a composite tenant key per ancestor.
 */
export const channelConstraints = (tableName: string, table: ChannelNamingColumns, channelType: ChannelEntityType) => {
  const ancestors = hierarchy.getOrderedAncestors(channelType);
  return [
    unique(`${tableName}_tenant_id_unique`).on(table.tenantId, table.id),
    unique(`${tableName}_tenant_id_slug_key`).on(table.tenantId, table.slug),
    index(`${tableName}_created_by_index`).on(table.createdBy),
    index(`${tableName}_updated_by_index`).on(table.updatedBy),
    ...ancestors.map((type) => ancestorIndex(tableName, table, type)),
    ...channelForeignKeys(table, ancestors),
  ];
};

type MembershipChannelColumns = EntityIdColumns<ChannelTypeBelowOrganization & EntityType, NullableUuid>;

/** Fresh nullable id columns per call, one per sub-organization channel type: two tables never share a builder. */
export const membershipChannelColumns = (): MembershipChannelColumns => {
  const columns: Record<string, NullableUuid> = {};

  for (const channelType of appConfig.channelEntityTypes) {
    if (channelType === 'organization') continue;
    columns[appConfig.entityIdColumnKeys[channelType]] = uuid();
  }

  return columns as MembershipChannelColumns;
};

/** The composite tenant key of `organizationId` and of each `membershipChannelColumns` column. */
export const membershipChannelForeignKeys = (table: ChannelNamingColumns) => channelForeignKeys(table, appConfig.channelEntityTypes);

/** `channel_id` equals its `channel_type`'s id column, whose composite tenant key thus covers `channel_id` too. */
export const membershipChannelIdCheck = (tableName: string, table: Record<string, PgColumn>) =>
  check(
    `${tableName}_channel_id_check`,
    sql.join(
      appConfig.channelEntityTypes.map(
        (type) =>
          sql`(${table.channelType} = ${sql.raw(`'${type}'`)} AND ${table.channelId} IS NOT DISTINCT FROM ${table[appConfig.entityIdColumnKeys[type]]})`,
      ),
      sql` OR `,
    ),
  );

/** `role` is one its `channel_type` declares, whichever writer inserts or updates the row. */
export const channelRoleCheck = (tableName: string, table: { channelType: PgColumn; role: PgColumn }) =>
  check(
    `${tableName}_role_check`,
    sql.join(
      appConfig.channelEntityTypes.map((type) => {
        const declaredRoles = hierarchy.getRoles(type).map((role) => `'${role}'`);
        return sql`(${table.channelType} = ${sql.raw(`'${type}'`)} AND ${table.role} IN (${sql.raw(declaredRoles.join(', '))}))`;
      }),
      sql` OR `,
    ),
  );

/** A nullable id column per ancestor channel of any product type, for tables that hold rows of several types. */
export const activityChannelColumns = (): ActivityChannelColumns => {
  const columns: Record<string, NullableUuid> = {};

  const ancestorTypes = new Set(appConfig.productEntityTypes.flatMap((entityType) => hierarchy.getOrderedAncestors(entityType)));
  for (const channelType of ancestorTypes) columns[appConfig.entityIdColumnKeys[channelType]] = uuid();

  return columns as ActivityChannelColumns;
};
