import {
  type Access,
  appConfig,
  buildSubject,
  type ChannelEntityType,
  type ChannelIdColumns,
  checkAccess,
  type EntityType,
  hierarchy,
  isChannel,
} from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { ActorBinding } from '#/core/context';
import { resolveCollectionReadFilter } from '#/permissions/collection-scope';

/** A channel row: its id and the id columns of the channels above it. */
export type ChannelRow = { id: string } & Partial<ChannelIdColumns>;

/**
 * Whether the caller reads every row of `entityType` under the channel, wherever below it the row lives and whoever
 * wrote it: only then does a total or a newest stamp of the type tell nothing the caller could not list. A product or
 * `user` takes an organization-wide read or an unconditional grant at the channel or above that reaches its whole
 * subtree. A channel type asks the engine about a stand-in row below the channel.
 * @param entityType - A descendant of `channelType`, or `user` for the membership rows under the channel.
 * @returns false for a channel row that lacks the id column of a channel above it.
 */
export const readsWholeSubtree = (
  access: Access<ActorBinding>,
  entityType: EntityType,
  channelType: ChannelEntityType,
  channel: ChannelRow,
): boolean => {
  const idAt: Partial<Record<string, string | null>> = { [channelType]: channel.id };
  for (const level of hierarchy.getOrderedAncestors(channelType)) idAt[level] = channel[appConfig.entityIdColumnKeys[level]];

  if (isChannel(entityType)) {
    // A level between the channel and the row gets an id no one holds a grant on, and `createdBy: null` misses every `own` cell.
    const columns = Object.fromEntries(
      hierarchy.getOrderedAncestors(entityType).map((level) => [appConfig.entityIdColumnKeys[level], idAt[level] ?? generateId()]),
    );
    return checkAccess(access, 'read', buildSubject(entityType, columns, { createdBy: null })).allowed;
  }

  const organizationId = idAt.organization;
  if (!organizationId) return false;
  const filter = resolveCollectionReadFilter(access, entityType, organizationId);
  if (filter.orgWide) return true;
  // A conditional scope reads some rows of its channel, and a home-only one none below it.
  return filter.scopes.some(({ channelType: level, channelIds, condition, deeperChannels }) => {
    const id = idAt[level];
    return !condition && !deeperChannels && !!id && channelIds.includes(id);
  });
};
