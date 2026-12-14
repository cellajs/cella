// review:unreviewed

import { sql } from 'drizzle-orm';
import { type AnyPgTable, check, foreignKey, index, type PgColumn, uuid } from 'drizzle-orm/pg-core';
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

type NotNullUuid = ReturnType<ReturnType<typeof uuid>['notNull']>;
type NullableUuid = ReturnType<typeof uuid>;
/** A channel table, with the columns a sub-organization id column references. */
export interface ChannelTable extends AnyPgTable {
  id: PgColumn;
  tenantId: PgColumn;
}

/** Called only while drizzle builds constraints, which makes the channel-product import cycle harmless. */
const channelTable = (channelType: ChannelEntityType): ChannelTable => channelTables[channelType]();

/** A row can never name a channel of another tenant; a null channel id goes unchecked. */
const channelForeignKeys = (table: Record<string, PgColumn>, channelTypes: readonly ChannelEntityType[]) =>
  channelTypes
    .filter((type) => type !== 'organization')
    .map((type) => {
      const channel = channelTable(type);
      const columns: [PgColumn, PgColumn] = [table.tenantId, table[appConfig.entityIdColumnKeys[type]]];
      return foreignKey({ columns, foreignColumns: [channel.tenantId, channel.id] }).onDelete('cascade');
    });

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

/** An index and a composite tenant key per sub-organization ancestor; empty for an organization-homed product. */
export const channelRelationConstraints = (
  tableName: string,
  table: Record<string, PgColumn>,
  entityType: ProductEntityType | ChannelTypeBelowOrganization,
) => {
  const ancestors = hierarchy.getOrderedAncestors(entityType);
  const indexes = ancestors
    .filter((type) => type !== 'organization')
    .map((type) => index(`${tableName}_${entityIdColumnName(type)}_index`).on(table[appConfig.entityIdColumnKeys[type]]));
  return [...indexes, ...channelForeignKeys(table, ancestors)];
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

/** The composite tenant key of each `membershipChannelColumns` column. */
export const membershipChannelForeignKeys = (table: Record<string, PgColumn>) => channelForeignKeys(table, appConfig.channelEntityTypes);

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

/** A `(<channel>_id, user_id, hidden)` index per sub-organization channel, for member lookups in a channel. */
export const membershipChannelIndexes = (tableName: string, table: Record<string, PgColumn>) =>
  appConfig.channelEntityTypes
    .filter((channelType) => channelType !== 'organization')
    .map((channelType) => {
      const channel = entityIdColumnName(channelType).replace(/_id$/, '');
      return index(`${tableName}_${channel}_user_hidden_idx`).on(table[appConfig.entityIdColumnKeys[channelType]], table.userId, table.hidden);
    });

/** A nullable id column per ancestor channel of any product type, for tables that hold rows of several types. */
export const activityChannelColumns = (): ActivityChannelColumns => {
  const columns: Record<string, NullableUuid> = {};

  const ancestorTypes = new Set(appConfig.productEntityTypes.flatMap((entityType) => hierarchy.getOrderedAncestors(entityType)));
  for (const channelType of ancestorTypes) columns[appConfig.entityIdColumnKeys[channelType]] = uuid();

  return columns as ActivityChannelColumns;
};
