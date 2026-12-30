// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';
import type { ChannelEntityType, ProductEntityType, RequiredAncestorIds } from '../../types.ts';
import { entityIdColumnKey } from '../config-builder/entity-id-column.ts';
import { generateId } from '../utils/entity-id.ts';
import type { AncestorChannelIds, ChannelIdColumns, RowToCheck } from './engine/types.ts';
import { MissingAncestorError } from './missing-ancestor-error.ts';

/** Ancestor id columns, each one of `TEntityType` required where the call knows the one type. */
export type AncestorIdColumns<TEntityType extends string> = Partial<ChannelIdColumns> & RequiredAncestorIds<TEntityType>;

/**
 * An entity row as `rowToCheck` reads it: its id, creator and ancestor id columns, and fields for row-derived rules.
 * `createdBy` is required: a select without it would deny a creator their own row.
 */
export type CheckableRow<TEntityType extends string = string> = { id: string; createdBy: string | null } & AncestorIdColumns<TEntityType> &
  Record<string, unknown>;

/** Exposes the full row to row-derived rules. */
export const rowToCheck = <TEntityType extends ChannelEntityType | ProductEntityType>(
  entityType: TEntityType,
  entity: CheckableRow<TEntityType>,
): RowToCheck => rowToCheckFrom(entityType, entity, { id: entity.id, createdBy: entity.createdBy, fields: entity });

/**
 * A row to check from database-shaped ancestor id columns; other properties are ignored.
 * `null` marks an unused ancestor.
 * @param options - For a row that does not exist yet, leave `id` and `createdBy` out.
 * @throws MissingAncestorError when a required ancestor id is `undefined`
 */
export function rowToCheckFrom<TEntityType extends ChannelEntityType | ProductEntityType>(
  entityType: TEntityType,
  ancestorChannelIds: AncestorIdColumns<TEntityType>,
  { id = generateId(), createdBy = null, fields }: { id?: string; createdBy?: string | null; fields?: Record<string, unknown> } = {},
): RowToCheck {
  const channelIds: AncestorChannelIds = {};

  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    const column = entityIdColumnKey(ancestor);
    const value = ancestorChannelIds[column];
    if (value === undefined) throw new MissingAncestorError(entityType, ancestor, column);
    channelIds[ancestor] = value;
  }

  return { entityType, id, createdBy, channelIds, ...(fields && { fields }) };
}

/**
 * A person as seen through a membership row of `channelType`; the `read` cell on `user` decides.
 * @param channel - The channel row, or a membership row with its `channelId` as `id`.
 * @throws MissingAncestorError when the channel lacks an ancestor id
 */
export function peopleToCheck<TChannelType extends ChannelEntityType>(
  channelType: TChannelType,
  channel: { id: string } & AncestorIdColumns<TChannelType>,
): RowToCheck {
  const { channelIds } = rowToCheckFrom(channelType, channel, { id: channel.id });
  return { entityType: 'user', createdBy: null, channelIds: { ...channelIds, [channelType]: channel.id } };
}
