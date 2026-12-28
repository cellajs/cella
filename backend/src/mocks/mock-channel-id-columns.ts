// review:unreviewed

import {
  type AncestorChannelType,
  type ChannelEntityType,
  type EntityIdColumns,
  type EntityType,
  entityIdColumnKey,
  type HomeChannelType,
  hierarchy,
  type NullableAncestorType,
  type ProductEntityType,
} from 'shared';
import { mockUuid } from '#/mocks/mock-ids';

type MockChannelIdColumns = EntityIdColumns<ChannelEntityType, string>;

type MockEntityChannelIdColumns<E extends string> = EntityIdColumns<AncestorChannelType<E> & EntityType, string>;

const mockIdColumns = (entityTypes: Iterable<ChannelEntityType>) => {
  const columns: Record<string, string> = {};
  for (const entityType of entityTypes) columns[entityIdColumnKey(entityType)] = mockUuid();
  return columns;
};

/** One mock id per configured channel type's id column. */
export const generateMockChannelIdColumns = (): MockChannelIdColumns => mockIdColumns(hierarchy.channelTypes) as MockChannelIdColumns;

/** One mock id per ancestor channel id column of a product type. */
export const generateMockEntityChannelIdColumns = <E extends ProductEntityType>(entityType: E): MockEntityChannelIdColumns<E> =>
  mockIdColumns(hierarchy.getOrderedAncestors(entityType)) as MockEntityChannelIdColumns<E>;

type MockActivityChannelIdColumns = EntityIdColumns<AncestorChannelType<ProductEntityType> & EntityType, string>;

/** Mirrors the unique strict-ancestor columns in `activityChannelColumns`. */
export const generateMockActivityChannelIdColumns = (): MockActivityChannelIdColumns =>
  mockIdColumns(new Set(hierarchy.productTypes.flatMap((entityType) => hierarchy.getOrderedAncestors(entityType)))) as MockActivityChannelIdColumns;

/** A create item's home ids as `homeFieldsSchema` types them: optional for a nullable ancestor. */
type CreateItemHomeIds<E extends ProductEntityType> = EntityIdColumns<Exclude<HomeChannelType<E>, NullableAncestorType<E>> & EntityType, string> &
  Partial<EntityIdColumns<Extract<HomeChannelType<E>, NullableAncestorType<E>> & EntityType, string>>;

/** The home id a create item specifies for `row`: its deepest home below the organization, and none for a row in the organization. */
export const homeIdsOf = <E extends ProductEntityType>(entityType: E, row: Record<string, unknown>): CreateItemHomeIds<E> => {
  const homes = hierarchy.getPossibleHomeChannels(entityType).filter((type) => type !== 'organization');
  const key = homes.map((type) => entityIdColumnKey(type)).find((idKey) => typeof row[idKey] === 'string');
  // Cast: the key is built per hierarchy level at runtime, which the mapped type cannot follow.
  return (key ? { [key]: row[key] } : {}) as CreateItemHomeIds<E>;
};
