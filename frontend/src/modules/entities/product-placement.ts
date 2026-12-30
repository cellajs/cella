// review:unreviewed

import {
  type AncestorChannelType,
  type ChannelEntityType,
  type EntityIdColumns,
  entityIdColumnKey,
  hierarchy,
  type ProductEntityType,
  recordFromKeys,
} from 'shared';

/** Ids of the channels below the organization that a product of type `T` is homed in. `V` is `string | null` for the columns of a row. */
export type ProductPlacement<T extends ProductEntityType, V extends string | null = string> = Partial<
  EntityIdColumns<Exclude<AncestorChannelType<T>, 'organization'>, V>
>;

/** A row holds every ancestor id, null for none. A placement holds only the id of its home. */
type ChannelIdColumns = Partial<EntityIdColumns<ChannelEntityType, string | null>>;

/** A placement of one channel, typed over every channel below the organization so that it fits each product's placement. */
type ChannelPlacement = Partial<EntityIdColumns<Exclude<ChannelEntityType, 'organization'>, string>>;

export interface ProductHome {
  id: string;
  type: ChannelEntityType;
}

/** The home channel of a product: the deepest channel its row or placement holds an id for, as the server resolves it. Null when it holds none. */
export function resolveProductHome(entityType: ProductEntityType, row: ChannelIdColumns): ProductHome | null {
  // The hierarchy rejects a row without a column. A placement holds one column, the others absent or undefined.
  const ids = recordFromKeys(hierarchy.getOrderedAncestors(entityType).map(entityIdColumnKey), (key) => row[key] ?? null);
  return hierarchy.resolveNonNullAncestors(entityType, ids).at(0) ?? null;
}

/** The placement of one channel. Empty for the organization, which a placement never holds. */
export function channelPlacement(type: ChannelEntityType, id: string): ChannelPlacement {
  return type === 'organization' ? {} : { [entityIdColumnKey(type)]: id };
}

/** The placement a create sends: the home alone, since the server derives the ancestors. */
export function homePlacement(entityType: ProductEntityType, row: ChannelIdColumns): ChannelPlacement {
  const home = resolveProductHome(entityType, row);
  return home ? channelPlacement(home.type, home.id) : {};
}
