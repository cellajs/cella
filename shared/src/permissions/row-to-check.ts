// review:unreviewed

import { hierarchy } from '../../config/hierarchy-config.ts';
import type { ChannelEntityType, ProductEntityType } from '../../types.ts';
import { entityIdColumnKey } from '../config-builder/entity-id-column.ts';
import { generateId } from '../utils/entity-id.ts';
import type { AncestorChannelIds, ChannelIdColumns, RowToCheck } from './engine/types.ts';
import { MissingAncestorError } from './missing-ancestor-error.ts';

/**
 * A row to check from database-shaped ancestor id columns; other properties are ignored.
 * `null` marks an unused ancestor.
 * @throws MissingAncestorError when a required ancestor id is `undefined`
 */
export const rowToCheckFrom = (
  entityType: ChannelEntityType | ProductEntityType,
  ancestorChannelIds: Partial<ChannelIdColumns>,
  options?: { id?: string; createdBy?: string | null; fields?: Record<string, unknown> },
): RowToCheck => {
  const channelIds: AncestorChannelIds = {};

  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    const column = entityIdColumnKey(ancestor);
    const value = ancestorChannelIds[column];
    if (value === undefined) throw new MissingAncestorError(entityType, ancestor, column);
    channelIds[ancestor] = value;
  }

  return {
    entityType,
    id: options?.id ?? generateId(),
    channelIds,
    ...(options?.createdBy !== undefined && { createdBy: options.createdBy }),
    ...(options?.fields !== undefined && { fields: options.fields }),
  };
};

/** An entity row as `rowToCheck` reads it: its id, creator and ancestor id columns, and fields for row-derived rules. */
export type CheckableRow = { id: string; createdBy?: string | null } & Partial<ChannelIdColumns> & Record<string, unknown>;

/** Exposes the full row to row-derived rules. */
export const rowToCheck = (entityType: ChannelEntityType | ProductEntityType, entity: CheckableRow): RowToCheck =>
  rowToCheckFrom(entityType, entity, { id: entity.id, createdBy: entity.createdBy, fields: entity });

/**
 * A person as seen through a membership row of `channelType`; the `read` cell on `user` decides.
 * @param channel - The channel row, or a membership row with its `channelId` as `id`.
 * @throws MissingAncestorError when the channel lacks an ancestor id
 */
export const peopleToCheck = (channelType: ChannelEntityType, channel: { id: string } & Partial<ChannelIdColumns>): RowToCheck => {
  const { channelIds } = rowToCheckFrom(channelType, channel, { id: channel.id });
  return { entityType: 'user', channelIds: { ...channelIds, [channelType]: channel.id } };
};
